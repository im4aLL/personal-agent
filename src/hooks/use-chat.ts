"use client";

import type { FilePart, TextPart, UserContent } from "@ai-sdk/provider-utils";
import { APICallError, stepCountIs, streamText } from "ai";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { isProxyStreamError } from "#lib/ai";
import { createChatModel, resolveReasoningEffort } from "#lib/chat-model";
import { loadMemoryEnabled } from "#lib/config";
import {
  buildOutgoingContext,
  estimateTextTokens,
  estimateTokens,
  IMAGE_MIME_TYPES,
  resolveContextWindow,
  shouldCompact,
} from "#lib/context";
import { isGeminiProvider, shouldUseProxy } from "#lib/providers";
import type { SubagentRuntimeContext, SubagentTurnBudget } from "#lib/subagent.types";
import { generateConversationSummary, generateConversationTitle } from "#lib/title";
import { buildEnabledTools } from "#lib/tools/registry";
import type { Attachment, Message, MessageModelInfo } from "#lib/types/chat";
import { useAgentsStore } from "#store/agents";
import {
  createMessageId,
  DEFAULT_CONVERSATION_TITLE,
  getSelectedModelInfo,
  selectSelectedConversation,
  useChatStore,
} from "#store/chat";
import {
  abortConversationTurn,
  finishConversationTurn,
  startConversationTurn,
  updateConversationTurnPhase,
} from "./chat-stream-lifecycle";

const MAX_STREAM_RETRIES = 2;
const STREAM_RETRY_BASE_DELAY_MS = 1000;

// Raised when the provider connection ends before the response is complete
// (for example a gateway or network timeout during a long thinking phase).
// It is retryable: the app keeps trying instead of silently ending the turn.
class StreamIncompleteError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "StreamIncompleteError";
  }
}

// Raised when the model stops at its output token limit before the answer is
// complete. Retrying the same request cannot help, so the turn ends with a
// visible error instead of a silently truncated answer.
class StreamOutputLimitError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "StreamOutputLimitError";
  }
}

// Messages kept raw (never summarized) once compaction fires, per
// plans/context-compaction.md.
const COMPACTION_TAIL_SIZE = 18;

function compactionTailSize(messageCount: number): number {
  if (messageCount <= 1) {
    return 0;
  }

  return Math.min(COMPACTION_TAIL_SIZE, messageCount - 1);
}

/**
 * Resolves the provider, model, thinking level, and system prompt a subagent
 * inherits from the parent turn.
 *
 * It reads `useChatStore` at tool execution time, not when the tool was built,
 * so a provider or model change mid-turn applies to the next spawn. The system
 * prompt is rebuilt from live state for the same reason, and the conversation
 * summary and history are deliberately excluded: a subagent only sees the
 * parent system prompt plus its own task.
 *
 * @returns The runtime to inherit, or `null` when no provider or model is selected.
 */
function resolveSubagentRuntime(): SubagentRuntimeContext | null {
  const state = useChatStore.getState();
  const provider = state.providers.find((item) => item.id === state.selectedModel.providerId);

  if (!provider || !state.selectedModel.modelId) {
    return null;
  }

  return {
    providerName: provider.name,
    baseUrl: provider.baseUrl,
    apiKey: provider.apiKey,
    connectionMode: provider.connectionMode,
    modelId: state.selectedModel.modelId,
    thinkingLevel: state.thinkingLevel,
    systemPrompt: buildCurrentSystemPrompt() ?? "",
  };
}

/**
 * Reads a conversation title from live store state.
 *
 * The approval dialog names the source conversation, so the title is resolved at
 * attempt time rather than captured earlier: the user may have switched away
 * from the conversation, but the request still belongs to it.
 *
 * @param conversationId - Conversation whose title is needed.
 * @returns The stored title, or a neutral label when the row is gone.
 */
function conversationTitleFor(conversationId: string): string {
  const state = useChatStore.getState();
  const conversation = state.conversations.find((item) => item.id === conversationId);

  return conversation?.title ?? "this conversation";
}

function truncate(text: string, maxLength: number): string {
  if (text.length <= maxLength) return text;
  return `${text.slice(0, maxLength)}...`;
}

function isRetryableStreamError(error: unknown): boolean {
  if (error instanceof DOMException && error.name === "AbortError") return false;
  if (error instanceof StreamOutputLimitError) return false;
  if (error instanceof StreamIncompleteError) return true;
  if (isProxyStreamError(error)) return true;
  if (error instanceof TypeError && error.message.includes("fetch")) return true;
  if (error instanceof Error) {
    const msg = error.message.toLowerCase();
    if (
      msg.includes("network") ||
      msg.includes("timeout") ||
      msg.includes("econnrefused") ||
      msg.includes("no output") ||
      msg.includes("connection") ||
      msg.includes("stalled")
    )
      return true;
  }
  return false;
}

function logProviderCall(details: {
  providerName: string;
  baseUrl: string;
  modelId: string;
  messageCount: number;
}) {
  if (import.meta.env.DEV) {
    // eslint-disable-next-line no-console
    console.log(
      `[personal-agent] provider call: ${details.providerName} @ ${details.baseUrl} | model=${details.modelId} | messages=${details.messageCount}`,
    );
  }
}

function buildUserContent(message: Message): UserContent {
  const attachments = message.attachments ?? [];
  const imageAttachments = attachments.filter((a) => a.data && IMAGE_MIME_TYPES.includes(a.type));
  const textAttachments = attachments.filter((a) => a.data && !IMAGE_MIME_TYPES.includes(a.type));

  if (imageAttachments.length === 0 && textAttachments.length === 0) {
    return message.content;
  }

  const parts: Array<TextPart | FilePart> = [];

  for (const attachment of imageAttachments) {
    if (attachment.data) {
      parts.push({ type: "file", mediaType: attachment.type, data: attachment.data });
    }
  }

  for (const attachment of textAttachments) {
    if (attachment.data) {
      parts.push({ type: "text", text: `File: ${attachment.name}\n\n${attachment.data}` });
    }
  }

  if (message.content.trim()) {
    parts.push({ type: "text", text: message.content });
  }

  return parts;
}

const BASE_SYSTEM_PROMPT =
  "You are an AI assistant in Personal Agent, a desktop app created by Hadi (https://github.com/im4aLL).";

const MEMORY_SYSTEM_INSTRUCTION =
  "Memory is available through the remember and recall tools. Call recall when the user " +
  "refers to prior conversations or stored preferences. Call remember only for durable, " +
  "useful facts explicitly stated or clearly requested by the user. Store personal durable " +
  "facts such as name and address as long_term so they are available across conversations. " +
  "When recalling, pass keywords not the full sentence: for 'where do I live' call recall " +
  "with query 'address live name'.";

export function systemPromptFromState(state: {
  activeInstructionId: string | null;
  activeSkillId: string | null;
  activeAgentId: string | null;
  memoryEnabled: boolean;
  userInstructions: Array<{ id: string; content?: string | null }>;
  skills: Array<{ id: string; content?: string | null }>;
  customAgents: Array<{ id: string; content?: string | null }>;
}): string | undefined {
  const parts: string[] = [BASE_SYSTEM_PROMPT];

  if (state.memoryEnabled) {
    parts.push(MEMORY_SYSTEM_INSTRUCTION);
  }

  if (state.activeInstructionId) {
    const instruction = state.userInstructions.find((i) => i.id === state.activeInstructionId);
    if (instruction?.content) parts.push(instruction.content);
  }

  if (state.activeSkillId) {
    const skill = state.skills.find((s) => s.id === state.activeSkillId);
    if (skill?.content) parts.push(skill.content);
  }

  if (state.activeAgentId) {
    const agent = state.customAgents.find((a) => a.id === state.activeAgentId);
    if (agent?.content) parts.push(agent.content);
  }

  return parts.join("\n\n");
}

// Builds the system prompt from live store state plus the memory flag read at
// call time, so send/regenerate/edit paths never use a stale memoized prompt
// after Preferences changes.
export function buildCurrentSystemPrompt(): string | undefined {
  const agentsState = useAgentsStore.getState();
  return systemPromptFromState({
    activeInstructionId: agentsState.activeInstructionId,
    activeSkillId: agentsState.activeSkillId,
    activeAgentId: agentsState.activeAgentId,
    memoryEnabled: loadMemoryEnabled(),
    userInstructions: agentsState.userInstructions,
    skills: agentsState.skills,
    customAgents: agentsState.customAgents,
  });
}

// Development-only estimate of recall result text, counted only when the
// result actually returned memories. Turns without a recall hit add nothing.
// Reuses the formatter's own estimatedTokens so dev logging matches the cap
// accounting in formatRecallResult (labels + separators, no JSON overhead).
function estimateRecallResultTokens(output: unknown): number {
  if (!output || typeof output !== "object") return 0;
  const result = output as { memories?: unknown; estimatedTokens?: unknown };
  if (!Array.isArray(result.memories) || result.memories.length === 0) return 0;
  return typeof result.estimatedTokens === "number" && Number.isFinite(result.estimatedTokens)
    ? result.estimatedTokens
    : 0;
}

function buildCoreMessages(messages: Message[]) {
  return messages
    .filter((m) => m.role === "user" || m.role === "assistant")
    .map((message) => {
      if (message.role === "user") {
        return {
          role: "user" as const,
          content: buildUserContent(message),
        };
      }

      return {
        role: "assistant" as const,
        content: message.content,
      };
    });
}

export function useChat() {
  const conversation = useChatStore(selectSelectedConversation);
  const conversationId = conversation?.id ?? null;
  // Subscription source of truth for the current turn: the store keeps
  // activity per conversation id, so a stream that outlives this component
  // instance (conversation switch) still reports correctly.
  const isGenerating = useChatStore((state) =>
    conversationId ? Boolean(state.conversationActivity[conversationId]) : false,
  );
  // Derived from the same transient slice as `isGenerating`, so a manual
  // compaction is visible to every consumer of the store (the composer and the
  // fork guard) instead of only to this hook instance.
  const isCompacting = useChatStore((state) =>
    conversationId ? state.compactingConversations.has(conversationId) : false,
  );
  const providers = useChatStore((state) => state.providers);
  const selectedModel = useChatStore((state) => state.selectedModel);
  const disabledModels = useChatStore((state) => state.disabledModels);
  const thinkingLevel = useChatStore((state) => state.thinkingLevel);
  const addMessage = useChatStore((state) => state.addMessage);
  const appendMessageContent = useChatStore((state) => state.appendMessageContent);
  const appendMessageReasoning = useChatStore((state) => state.appendMessageReasoning);
  const setMessageOutput = useChatStore((state) => state.setMessageOutput);
  const setMessageStatus = useChatStore((state) => state.setMessageStatus);
  const setMessageError = useChatStore((state) => state.setMessageError);
  const resetMessageToolActivity = useChatStore((state) => state.resetMessageToolActivity);
  const setConversationTitle = useChatStore((state) => state.setConversationTitle);
  const setConversationSummary = useChatStore((state) => state.setConversationSummary);
  const setConversationCompacting = useChatStore((state) => state.setConversationCompacting);
  const persistConversation = useChatStore((state) => state.persistConversation);
  const deleteMessage = useChatStore((state) => state.deleteMessage);
  const regenerateMessage = useChatStore((state) => state.regenerate);
  const editMessageInStore = useChatStore((state) => state.editMessage);

  // Agents store
  const activeInstructionId = useAgentsStore((s) => s.activeInstructionId);
  const activeSkillId = useAgentsStore((s) => s.activeSkillId);
  const activeAgentId = useAgentsStore((s) => s.activeAgentId);
  const userInstructions = useAgentsStore((s) => s.userInstructions);
  const agentSkills = useAgentsStore((s) => s.skills);
  const agentCustomAgents = useAgentsStore((s) => s.customAgents);

  // Read at render time so the memoized prompt below always reflects the
  // latest Preferences; send/regenerate/edit paths additionally rebuild the
  // prompt fresh at call time (see buildCurrentSystemPrompt).
  const memoryEnabled = loadMemoryEnabled();

  const systemPrompt = useMemo(
    () =>
      systemPromptFromState({
        activeInstructionId,
        activeSkillId,
        activeAgentId,
        memoryEnabled,
        userInstructions,
        skills: agentSkills,
        customAgents: agentCustomAgents,
      }),
    [
      activeInstructionId,
      activeSkillId,
      activeAgentId,
      memoryEnabled,
      userInstructions,
      agentSkills,
      agentCustomAgents,
    ],
  );

  // Estimated tokens returned by recall calls in the latest completed turn.
  // Used only for development context-usage logging; memory content is never
  // added to the prompt automatically, so turns without a recall hit add
  // nothing here.
  const [lastRecallTokens, setLastRecallTokens] = useState(0);

  const [isOffline, setIsOffline] = useState(false);
  const compactAbortControllerRef = useRef<AbortController | null>(null);

  useEffect(() => {
    function handleOnline() {
      setIsOffline(false);
      toast.success("Back online");
    }
    function handleOffline() {
      setIsOffline(true);
      toast.error("You are offline", {
        description: "Check your network connection.",
        duration: Infinity,
        id: "offline-toast",
      });
    }

    window.addEventListener("online", handleOnline);
    window.addEventListener("offline", handleOffline);

    if (!navigator.onLine) {
      setIsOffline(true);
    }

    return () => {
      window.removeEventListener("online", handleOnline);
      window.removeEventListener("offline", handleOffline);
    };
  }, []);

  const activeProvider = useMemo(
    () => providers.find((provider) => provider.id === selectedModel.providerId),
    [providers, selectedModel.providerId],
  );

  useEffect(() => {
    if (!import.meta.env.DEV || !conversation || !activeProvider) {
      return;
    }

    // Skip mid-stream: content grows on every delta, so logging here would
    // flood the console and re-scan the whole message list each time.
    if (conversation.messages.some((message) => message.status === "streaming")) {
      return;
    }

    const outgoing = buildOutgoingContext(conversation.messages, {
      summary: conversation.summary,
      summarizedUpToId: conversation.summarizedUpToId,
    });
    const combinedSystemPrompt = outgoing.summaryText
      ? [systemPrompt, `Summary of earlier conversation:\n${outgoing.summaryText}`]
          .filter(Boolean)
          .join("\n\n")
      : (systemPrompt ?? "");
    // Recall result text is counted only when a recall call in the latest
    // turn actually returned content; ordinary turns add nothing here.
    const tokens =
      estimateTokens(outgoing.messages) +
      estimateTextTokens(combinedSystemPrompt) +
      lastRecallTokens;
    const window = resolveContextWindow(
      activeProvider.baseUrl,
      selectedModel.modelId,
      activeProvider.models,
    );

    // eslint-disable-next-line no-console
    console.log(
      `[personal-agent] context usage: ~${tokens} tokens / ${window} window (${outgoing.messages.length} outgoing messages, incl. system prompt${outgoing.summaryText ? " + summary" : ""}${lastRecallTokens > 0 ? ` + recall ~${lastRecallTokens}` : ""})`,
    );
  }, [conversation, activeProvider, selectedModel.modelId, systemPrompt, lastRecallTokens]);

  const canSend = Boolean(
    activeProvider &&
      !isOffline &&
      !disabledModels.has(`${selectedModel.providerId}:${selectedModel.modelId}`),
  );

  /**
   * Capability, not consent: a non-Gemini provider can delegate, but every
   * spawn still asks the user unless the one-shot toggle was on for that turn.
   */
  const canUseSubagents = Boolean(activeProvider && !isGeminiProvider(activeProvider.baseUrl));

  const stop = useCallback(() => {
    if (conversationId) {
      abortConversationTurn(conversationId);
    }
  }, [conversationId]);

  // Shared by auto-compact (streamAssistantResponse) and the manual compact
  // button (compactNow): generates a fresh summary over everything but the
  // raw tail, then persists it. Callers decide whether/when to invoke it.
  const runCompaction = useCallback(
    async (
      conversationId: string,
      contextMessages: Message[],
      signal: AbortSignal,
    ): Promise<{ summaryText: string; cutoffId: string } | null> => {
      if (!activeProvider) {
        return null;
      }

      const rawTailSize = compactionTailSize(contextMessages.length);
      if (rawTailSize <= 0) {
        return null;
      }

      const toSummarize = contextMessages.slice(0, contextMessages.length - rawTailSize);
      const cutoffId = toSummarize[toSummarize.length - 1]?.id;
      if (!cutoffId) {
        return null;
      }

      const summaryText = await generateConversationSummary(
        toSummarize,
        activeProvider,
        selectedModel.modelId,
        signal,
        conversationId,
      );

      setConversationSummary(conversationId, summaryText, cutoffId);
      persistConversation(conversationId);

      if (import.meta.env.DEV) {
        // eslint-disable-next-line no-console
        console.log(
          `[personal-agent] compacted context: summarized ${toSummarize.length} messages, kept ${rawTailSize} raw`,
        );
      }

      return { summaryText, cutoffId };
    },
    [activeProvider, selectedModel, setConversationSummary, persistConversation],
  );

  const compactNow = useCallback(async () => {
    if (!conversation || !activeProvider) {
      return;
    }

    // Second compaction for the same conversation while the first is still
    // awaiting would let the first `finally` clear the shared window, so an
    // overlapping run is rejected instead of stacking.
    if (useChatStore.getState().compactingConversations.has(conversation.id)) {
      return;
    }

    const contextMessages = conversation.messages;
    if (compactionTailSize(contextMessages.length) <= 0) {
      toast.error("Not enough messages to compact");
      return;
    }

    compactAbortControllerRef.current = new AbortController();
    const toastId = toast.loading("Compacting context...");

    try {
      // The compaction window lives in the transient slice, not in this hook, so
      // the composer and the fork guard see the same authoritative signal. Set
      // inside the `try` so a throw cannot leave the conversation flagged.
      setConversationCompacting(conversation.id, true);

      const result = await runCompaction(
        conversation.id,
        contextMessages,
        compactAbortControllerRef.current.signal,
      );

      if (result) {
        toast.success("Context compacted");
      }
    } catch (error) {
      if (!(error instanceof DOMException && error.name === "AbortError")) {
        if (import.meta.env.DEV) {
          // eslint-disable-next-line no-console
          console.error("[personal-agent] manual compaction failed", error);
        }
        toast.error("Failed to compact context");
      }
    } finally {
      toast.dismiss(toastId);
      setConversationCompacting(conversation.id, false);
      compactAbortControllerRef.current = null;
    }
  }, [conversation, activeProvider, runCompaction, setConversationCompacting]);

  /**
   * Runs the assistant turn itself: compaction, streaming, retries, title
   * generation, and error reporting.
   *
   * Kept separate from `streamAssistantResponse` below so that function stays a
   * small lifecycle wrapper (register the turn, run it, always clear it)
   * instead of growing the registry logic inline.
   *
   * @param conversationId - Conversation the turn belongs to.
   * @param turnController - Per-turn abort controller; its signal drives the compaction and provider requests.
   * @param contextMessages - Messages to send for this turn.
   * @param systemPrompt - System prompt to send, when one is active.
   * @param allowSubagents - Whether the composer's one-shot `Allow subagents` toggle was on for this turn.
   */
  const streamAssistantTurn = useCallback(
    async (
      conversationId: string,
      turnController: AbortController,
      contextMessages: Message[],
      systemPrompt?: string,
      allowSubagents = false,
    ) => {
      if (!activeProvider) {
        return;
      }

      const compactionSignal = turnController.signal;
      setLastRecallTokens(0);

      const modelInfo: MessageModelInfo = getSelectedModelInfo({
        providers,
        selectedModel,
      });

      const assistantMessage: Message = {
        id: createMessageId(),
        role: "assistant",
        content: "",
        status: "streaming",
        createdAt: new Date(),
        model: modelInfo,
        thinkingLevel,
      };

      const storedConversation = useChatStore
        .getState()
        .conversations.find((item) => item.id === conversationId);

      let outgoing = buildOutgoingContext(contextMessages, {
        summary: storedConversation?.summary,
        summarizedUpToId: storedConversation?.summarizedUpToId,
      });

      const hasValidSummary = outgoing.summaryText !== null;
      const rawTailSize = compactionTailSize(contextMessages.length);
      let compactionFailed = false;

      if (!hasValidSummary && rawTailSize > 0) {
        const tokens = estimateTokens(contextMessages) + estimateTextTokens(systemPrompt ?? "");
        const contextWindow = resolveContextWindow(
          activeProvider.baseUrl,
          selectedModel.modelId,
          activeProvider.models,
        );

        if (shouldCompact(tokens, contextWindow)) {
          const toastId = toast.loading("Compacting context...");

          try {
            const result = await runCompaction(conversationId, contextMessages, compactionSignal);

            if (result) {
              outgoing = buildOutgoingContext(contextMessages, {
                summary: result.summaryText,
                summarizedUpToId: result.cutoffId,
              });
            }
          } catch (error) {
            if (error instanceof DOMException && error.name === "AbortError") {
              return;
            }

            compactionFailed = true;

            if (import.meta.env.DEV) {
              // eslint-disable-next-line no-console
              console.error("[personal-agent] compaction failed", error);
            }
          } finally {
            toast.dismiss(toastId);
          }
        }
      }

      if (compactionFailed && outgoing.summaryText === null) {
        const tokens = estimateTokens(contextMessages) + estimateTextTokens(systemPrompt ?? "");
        const contextWindow = resolveContextWindow(
          activeProvider.baseUrl,
          selectedModel.modelId,
          activeProvider.models,
        );

        if (shouldCompact(tokens, contextWindow)) {
          toast.error("Conversation too long to send", {
            description: "Compaction failed. Try a shorter message or start a new chat.",
          });
          return;
        }

        toast.error("Failed to compact context", {
          description: "Sending full history instead.",
        });
      }

      addMessage(conversationId, assistantMessage);

      const combinedSystemPrompt = outgoing.summaryText
        ? [systemPrompt, `Summary of earlier conversation:\n${outgoing.summaryText}`]
            .filter(Boolean)
            .join("\n\n")
        : systemPrompt;

      logProviderCall({
        providerName: activeProvider.label,
        baseUrl: activeProvider.baseUrl,
        modelId: selectedModel.modelId,
        messageCount: outgoing.messages.length,
      });

      let lastError: unknown = null;

      // Opencode Go requires x-opencode-session and its CORS allowlist does
      // not include that header, so always route Go through the Rust proxy.
      // `createChatModel` applies the choice to the request itself; this flag
      // only shapes the error toast below.
      const useProxy = shouldUseProxy(activeProvider);

      // Reads what the interrupted attempt streamed so it can be restored if
      // every retry also fails, instead of leaving an empty bubble.
      const readPartialOutput = (): Pick<Message, "content" | "reasoning"> | null => {
        const stored = useChatStore
          .getState()
          .conversations.find((item) => item.id === conversationId);
        const message = stored?.messages.find((item) => item.id === assistantMessage.id);

        if (!message || (!message.content && !message.reasoning?.content)) {
          return null;
        }

        return { content: message.content, reasoning: message.reasoning };
      };

      // Total visible output length, used to keep the longest partial answer.
      const outputLength = (output: Pick<Message, "content" | "reasoning"> | null): number =>
        (output?.content.length ?? 0) + (output?.reasoning?.content.length ?? 0);

      let longestPartial: Pick<Message, "content" | "reasoning"> | null = null;

      // Tool counts are deliberately not cleared on abort or on exhausted
      // retries: the calls that ran did happen, so the partial turn keeps them
      // next to its output and error bubble. Calls that never settled are marked
      // interrupted after the turn instead, so no spinner outlives its turn.

      // One subagent budget per user turn, created outside the attempt loop so the
      // per-turn cap also counts runs started by the automatic in-turn retries.
      const subagentBudget: SubagentTurnBudget = { spawned: 0 };

      for (let attempt = 0; attempt <= MAX_STREAM_RETRIES; attempt++) {
        if (attempt > 0) {
          // Discard partial output from the interrupted attempt so the retry
          // does not concatenate duplicate reasoning or text.
          setMessageOutput(conversationId, assistantMessage.id, {
            content: "",
            reasoning: undefined,
          });
          // A retry restarts the count instead of duplicating it: the discarded
          // attempt's calls are no longer shown anywhere.
          resetMessageToolActivity(assistantMessage.id);
        }

        try {
          const model = createChatModel({
            providerName: activeProvider.name,
            baseUrl: activeProvider.baseUrl,
            apiKey: activeProvider.apiKey,
            connectionMode: activeProvider.connectionMode,
            conversationId,
            modelId: selectedModel.modelId,
          });

          const messages = buildCoreMessages(outgoing.messages);

          const conversationTitle = conversationTitleFor(conversationId);

          const tools = isGeminiProvider(activeProvider.baseUrl)
            ? {}
            : buildEnabledTools({
                conversationId,
                conversationTitle,
                allowSubagents,
                subagentBudget,
                resolveSubagentRuntime,
              });
          const hasTools = Object.keys(tools).length > 0;

          const { stream } = streamText({
            model,
            messages,
            ...(combinedSystemPrompt ? { system: combinedSystemPrompt } : {}),
            ...(hasTools ? { tools, stopWhen: stepCountIs(8) } : {}),
            abortSignal: turnController.signal,
            reasoning: resolveReasoningEffort(thinkingLevel),
          });

          let receivedAbort = false;
          let finishReason: string | null = null;
          let rawFinishReason: string | undefined;

          for await (const part of stream) {
            if (part.type === "text-delta") {
              updateConversationTurnPhase(conversationId, turnController, "streaming");
              appendMessageContent(conversationId, assistantMessage.id, part.text);
            } else if (part.type === "reasoning-delta") {
              updateConversationTurnPhase(conversationId, turnController, "thinking");
              appendMessageReasoning(conversationId, assistantMessage.id, part.text);
            } else if (part.type === "error") {
              throw part.error instanceof Error ? part.error : new Error(String(part.error));
            } else {
              const chatStore = useChatStore.getState();

              if (part.type === "tool-call") {
                chatStore.startToolCall(
                  assistantMessage.id,
                  conversationId,
                  part.toolCallId,
                  part.toolName,
                );
                updateConversationTurnPhase(conversationId, turnController, "tool", part.toolName);
              } else if (part.type === "tool-result") {
                chatStore.settleToolCall(assistantMessage.id, part.toolCallId, "succeeded");
                updateConversationTurnPhase(conversationId, turnController, "streaming");
              } else if (part.type === "tool-error") {
                chatStore.settleToolCall(assistantMessage.id, part.toolCallId, "failed");
                updateConversationTurnPhase(conversationId, turnController, "streaming");
              } else if (part.type === "abort") {
                receivedAbort = true;
              } else if (part.type === "finish") {
                finishReason = part.finishReason;
                rawFinishReason = part.rawFinishReason;
              }

              if (import.meta.env.DEV) {
                if (part.type === "tool-call") {
                  // eslint-disable-next-line no-console
                  console.log(`[personal-agent] tool call: ${part.toolName}`, part.input);
                } else if (part.type === "tool-result") {
                  // eslint-disable-next-line no-console
                  console.log(`[personal-agent] tool result: ${part.toolName}`, part.output);
                  if (part.toolName === "recall") {
                    const recalledTokens = estimateRecallResultTokens(part.output);
                    if (recalledTokens > 0) {
                      setLastRecallTokens((previous) => previous + recalledTokens);
                    }
                  }
                } else if (part.type === "tool-error") {
                  // eslint-disable-next-line no-console
                  console.log(`[personal-agent] tool error: ${part.toolName}`, part.error);
                } else if (part.type === "finish") {
                  // eslint-disable-next-line no-console
                  console.log(
                    `[personal-agent] stream finished: ${part.finishReason} (raw: ${part.rawFinishReason ?? "none"})`,
                  );
                }
              }
            }
          }

          if (receivedAbort || turnController.signal.aborted) {
            // The user stopped the turn: keep whatever arrived so far.
            setMessageStatus(conversationId, assistantMessage.id, "sent");
            persistConversation(conversationId);
            lastError = null;
            break;
          }

          // The provider can close the connection mid-response without sending
          // an error chunk: an upstream gateway or network timeout during a
          // long thinking phase ends the SSE body cleanly. The SDK still emits
          // a finish part, so its presence only proves the stream ended. The
          // provider's raw finish reason is the real completion signal; when
          // it is missing, the response was cut off and is retried instead of
          // being marked complete with a truncated answer.
          if (rawFinishReason == null) {
            throw new StreamIncompleteError(
              "The model connection ended before the response was complete",
            );
          }

          if (finishReason === "length") {
            throw new StreamOutputLimitError(
              "The model reached its output limit before the answer was complete",
            );
          }

          setMessageStatus(conversationId, assistantMessage.id, "sent");
          persistConversation(conversationId);

          const currentConversation = useChatStore
            .getState()
            .conversations.find((item) => item.id === conversationId);

          if (
            currentConversation &&
            currentConversation.title === DEFAULT_CONVERSATION_TITLE &&
            currentConversation.messages.length === 2 &&
            currentConversation.messages[0]?.role === "user" &&
            currentConversation.messages[1]?.id === assistantMessage.id
          ) {
            const firstUserMessage = currentConversation.messages[0].content;
            const titleProvider = providers.find((p) => p.id === modelInfo.providerId);

            if (titleProvider) {
              try {
                const title = await generateConversationTitle(
                  firstUserMessage,
                  titleProvider,
                  modelInfo.modelId,
                  conversationId,
                );
                setConversationTitle(conversationId, title);
                persistConversation(conversationId);
              } catch {
                setConversationTitle(conversationId, DEFAULT_CONVERSATION_TITLE);
                persistConversation(conversationId);
              }
            }
          }

          lastError = null;
          break;
        } catch (error) {
          lastError = error;

          if (error instanceof DOMException && error.name === "AbortError") {
            setMessageStatus(conversationId, assistantMessage.id, "sent");
            lastError = null;
            break;
          }

          if (!isRetryableStreamError(error) || attempt >= MAX_STREAM_RETRIES) {
            break;
          }

          const partial = readPartialOutput();
          if (outputLength(partial) > outputLength(longestPartial)) {
            longestPartial = partial;
          }

          const delay = STREAM_RETRY_BASE_DELAY_MS * 2 ** attempt;
          if (import.meta.env.DEV) {
            // eslint-disable-next-line no-console
            console.log(
              `[personal-agent] stream retry ${attempt + 1}/${MAX_STREAM_RETRIES} after ${delay}ms`,
            );
          }
          await new Promise((resolve) => setTimeout(resolve, delay));

          if (turnController.signal.aborted) {
            // Stopped while waiting to retry: keep what the last attempt
            // produced and end the turn quietly, instead of waking up to wipe
            // the partial output and send a request that is already cancelled.
            setMessageStatus(conversationId, assistantMessage.id, "sent");
            lastError = null;
            break;
          }
        }
      }

      // Any call still running when the turn is over will never receive its
      // settlement part: the user stopped it, the stream failed terminally, or
      // retries were exhausted. Finalizing them here keeps the row truthful
      // instead of leaving a spinner for the rest of the session.
      useChatStore.getState().interruptRunningToolCalls(assistantMessage.id);

      if (lastError) {
        const currentOutput = readPartialOutput();
        if (!currentOutput && longestPartial) {
          setMessageOutput(conversationId, assistantMessage.id, longestPartial);
        }

        let message =
          lastError instanceof Error ? lastError.message : "Failed to generate response";
        const isNetworkError =
          lastError instanceof TypeError && lastError.message.includes("fetch");

        if (APICallError.isInstance(lastError)) {
          // eslint-disable-next-line no-console
          console.error("[personal-agent] API call failed", {
            statusCode: lastError.statusCode,
            url: lastError.url,
            responseBody: lastError.responseBody,
          });
          if (lastError.responseBody) {
            message = `${message}: ${truncate(lastError.responseBody, 500)}`;
          }
        }

        setMessageError(conversationId, assistantMessage.id, message);
        toast.error("Failed to generate response", {
          description: isNetworkError
            ? "Network error. Check your connection or try again."
            : useProxy
              ? "Proxy request failed. The backend may be unreachable."
              : message,
        });
      }
    },
    [
      activeProvider,
      providers,
      selectedModel,
      thinkingLevel,
      addMessage,
      appendMessageContent,
      appendMessageReasoning,
      setMessageOutput,
      setMessageStatus,
      setMessageError,
      setConversationTitle,
      persistConversation,
      runCompaction,
      resetMessageToolActivity,
    ],
  );

  /**
   * Owns the lifecycle of one assistant turn: registers it so the sidebar can
   * show activity and the stop button can reach it after a conversation switch,
   * then clears it in `finally` so success, abort, error, compaction bail-out,
   * and unexpected throws all end the same way.
   *
   * @param conversationId - Conversation the turn belongs to.
   * @param contextMessages - Messages to send for this turn.
   * @param systemPrompt - System prompt to send, when one is active.
   * @param options - Turn options; `allowSubagents` is the captured one-shot toggle value.
   */
  const streamAssistantResponse = useCallback(
    async (
      conversationId: string,
      contextMessages: Message[],
      systemPrompt?: string,
      options?: { allowSubagents?: boolean },
    ) => {
      if (!activeProvider) {
        return;
      }

      const turnController = startConversationTurn(conversationId);

      try {
        await streamAssistantTurn(
          conversationId,
          turnController,
          contextMessages,
          systemPrompt,
          options?.allowSubagents === true,
        );
      } finally {
        finishConversationTurn(conversationId, turnController);
      }
    },
    [activeProvider, streamAssistantTurn],
  );

  /**
   * Sends one user message and runs the assistant turn for it.
   *
   * @param content - User message text.
   * @param attachments - Pending attachments, when any.
   * @param options - Per-turn options; `allowSubagents` comes from the composer's one-shot toggle.
   */
  const sendMessage = useCallback(
    async (content: string, attachments?: Attachment[], options?: { allowSubagents?: boolean }) => {
      if (!activeProvider || isCompacting) {
        return;
      }

      let trimmed = content.trim();
      const hasAttachments = attachments && attachments.length > 0;
      if (!trimmed && !hasAttachments) {
        return;
      }

      // Parse slash commands: /skillname or /agentname at the start of the message
      const agentsState = useAgentsStore.getState();
      let slashActivatedSkillId: string | null = null;
      let slashActivatedAgentId: string | null = null;

      const slashMatch = trimmed.match(/^\/(\S+)(?:\s+(.*))?$/s);
      if (slashMatch) {
        const commandName = slashMatch[1] ?? "";
        const rest = slashMatch[2] ?? "";

        // Check skills
        const matchedSkill = agentsState.skills.find(
          (s) => s.name.toLowerCase() === commandName.toLowerCase(),
        );
        if (matchedSkill) {
          slashActivatedSkillId = matchedSkill.id;
          agentsState.activateSkill(matchedSkill.id);
          trimmed = rest.trim();
        }

        // Check agents
        if (!slashActivatedSkillId) {
          const matchedAgent = agentsState.customAgents.find(
            (a) => a.name.toLowerCase() === commandName.toLowerCase(),
          );
          if (matchedAgent) {
            slashActivatedAgentId = matchedAgent.id;
            agentsState.activateAgent(matchedAgent.id);
            trimmed = rest.trim();
          }
        }
      }

      // If the slash command consumed the entire message, don't send empty
      if (!trimmed && !hasAttachments && (slashActivatedSkillId || slashActivatedAgentId)) {
        // User just typed /skillname with no message - still send an empty message
        // so the skill/agent system prompt is injected
      }

      // Build system prompt from the freshly activated state (not from the useMemo
      // closure, which is stale at this point because activateSkill/activateAgent
      // were called synchronously above and React has not re-rendered yet).
      // buildCurrentSystemPrompt also reads the memory flag at send time so a
      // Preferences change applies to the next request without a reload.
      const activePrompt = buildCurrentSystemPrompt();

      const currentConversation = selectSelectedConversation(useChatStore.getState());
      if (!currentConversation) {
        return;
      }

      const userMessage: Message = {
        id: createMessageId(),
        role: "user",
        content: trimmed || "Hello",
        attachments: hasAttachments ? attachments : undefined,
        createdAt: new Date(),
      };

      addMessage(currentConversation.id, userMessage);

      await streamAssistantResponse(
        currentConversation.id,
        [...currentConversation.messages, userMessage],
        activePrompt,
        { allowSubagents: options?.allowSubagents === true },
      );

      // One-shot: deactivate skill/agent after response completes
      if (slashActivatedSkillId) {
        useAgentsStore.getState().deactivateSkill();
      }
      if (slashActivatedAgentId) {
        useAgentsStore.getState().deactivateAgent();
      }
    },
    [activeProvider, isCompacting, addMessage, streamAssistantResponse],
  );

  const regenerate = useCallback(async () => {
    if (!conversation || !activeProvider || isCompacting) {
      return;
    }

    const lastMessage = conversation.messages[conversation.messages.length - 1];
    if (lastMessage?.role !== "assistant") {
      return;
    }

    regenerateMessage(conversation.id);

    const currentConversation = useChatStore
      .getState()
      .conversations.find((item) => item.id === conversation.id);

    if (!currentConversation || currentConversation.messages.length === 0) {
      return;
    }

    await streamAssistantResponse(
      currentConversation.id,
      currentConversation.messages,
      buildCurrentSystemPrompt(),
    );
  }, [conversation, activeProvider, isCompacting, regenerateMessage, streamAssistantResponse]);

  const editMessage = useCallback(
    async (messageId: string, content: string) => {
      if (!conversation || !activeProvider || isCompacting) {
        return;
      }

      const target = conversation.messages.find((message) => message.id === messageId);
      if (target?.role !== "user") {
        return;
      }

      editMessageInStore(conversation.id, messageId, content);

      const currentConversation = useChatStore
        .getState()
        .conversations.find((item) => item.id === conversation.id);

      if (!currentConversation || currentConversation.messages.length === 0) {
        return;
      }

      await streamAssistantResponse(
        currentConversation.id,
        currentConversation.messages,
        buildCurrentSystemPrompt(),
      );
    },
    [conversation, activeProvider, isCompacting, editMessageInStore, streamAssistantResponse],
  );

  const retry = useCallback(() => {
    if (!conversation) {
      return;
    }

    const messages = conversation.messages;
    let errorIndex = -1;
    for (let index = messages.length - 1; index >= 0; index--) {
      const message = messages[index];
      if (message?.role === "assistant" && message.status === "error") {
        errorIndex = index;
        break;
      }
    }

    if (errorIndex === -1) {
      return;
    }

    let userMessage: Message | undefined;
    for (let index = errorIndex - 1; index >= 0; index--) {
      const message = messages[index];
      if (message?.role === "user") {
        userMessage = message;
        break;
      }
    }

    if (!userMessage) {
      return;
    }

    const errorMessage = messages[errorIndex];
    if (!errorMessage) {
      return;
    }

    deleteMessage(conversation.id, errorMessage.id);
    void sendMessage(userMessage.content);
  }, [conversation, deleteMessage, sendMessage]);

  return {
    messages: conversation?.messages ?? [],
    systemPrompt,
    isGenerating,
    isOffline,
    isCompacting,
    canSend,
    canUseSubagents,
    sendMessage,
    stop,
    retry,
    regenerate,
    editMessage,
    compactNow,
  };
}
