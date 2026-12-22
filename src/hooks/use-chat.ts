"use client";

import type { FilePart, TextPart, UserContent } from "@ai-sdk/provider-utils";
import { APICallError, streamText } from "ai";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { isProxyStreamError } from "#lib/ai";
import { createChatModel, resolveReasoningEffort } from "#lib/chat-model";
import { loadAllowForgetting, loadAllowSubagents, loadMemoryEnabled } from "#lib/config";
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
import type { ProviderTokenUsage } from "#lib/usage.types";
import { useAgentsStore } from "#store/agents";
import {
  createMessageId,
  DEFAULT_CONVERSATION_TITLE,
  getSelectedModelInfo,
  selectSelectedConversation,
  useChatStore,
} from "#store/chat";
import { createQueuedMessageId, MAX_QUEUED_MESSAGES } from "#store/chat-transient";
import {
  abortConversationTurn,
  finishConversationTurn,
  startConversationTurn,
  updateConversationTurnPhase,
} from "./chat-stream-lifecycle";
import { drainConversationQueue } from "./chat-turn-runner";
import type { TurnOutcome } from "./chat-turn-runner.types";
import { createTurnUsageRecorder } from "./chat-usage";
import type { TurnContext } from "./use-chat.types";

const MAX_STREAM_RETRIES = 2;
const STREAM_RETRY_BASE_DELAY_MS = 1000;

/**
 * Keeps the SDK tool loop running until the model answers without calling a
 * tool.
 *
 * The SDK's default is one step, so a tool-enabled turn has to pass a stop
 * condition to keep going. Returning `false` on every check means there is no
 * step budget: the turn ends when the model stops asking for tools, however
 * many steps that takes, and the user owns stopping through the Stop button.
 * A fixed budget used to cut research turns off mid-work, which is why this
 * replaced it.
 *
 * @returns Always `false`, so the step count never stops the loop.
 */
function continueUntilAnswered(): boolean {
  return false;
}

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

// Raised when a completed stream carried no visible text at all. A retry is not
// attempted automatically because repeating the request would only repeat the
// same work; the turn ends with a visible error and the retry button instead of
// an empty bubble that looks like a silent failure.
class StreamEmptyResponseError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "StreamEmptyResponseError";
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

/**
 * Resolves the provider, model, and thinking level a turn must use right now.
 *
 * It reads `useChatStore` at call time instead of a render closure, so a queued
 * message that flushes later, or a model change made while an earlier turn is
 * still streaming, is honored by the turn that actually starts. The system
 * prompt is resolved separately at send time by `buildCurrentSystemPrompt`.
 *
 * @returns The live turn context, or `null` when the selected provider is gone.
 */
function resolveTurnContext(): TurnContext | null {
  const state = useChatStore.getState();
  const provider = state.providers.find((item) => item.id === state.selectedModel.providerId);

  if (!provider) {
    return null;
  }

  return { provider, selectedModel: state.selectedModel, thinkingLevel: state.thinkingLevel };
}

function truncate(text: string, maxLength: number): string {
  if (text.length <= maxLength) return text;
  return `${text.slice(0, maxLength)}...`;
}

function isRetryableStreamError(error: unknown): boolean {
  if (error instanceof DOMException && error.name === "AbortError") return false;
  if (error instanceof StreamOutputLimitError) return false;
  if (error instanceof StreamEmptyResponseError) return false;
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

// Memory rules for the model. Besides when to read and write, it now carries the
// destructive-action rules for `forget`: an explicit request only, an id the
// model actually received, one memory per call, and a question when several
// could match. Deletion still requires the user's persistent `Allow agent to
// forget memories` switch in Settings > Preferences, which the tool itself
// enforces; this text only shapes the request and points at that switch when it
// refuses.
const MEMORY_SYSTEM_INSTRUCTION =
  "Memory is available through the remember, recall, and forget tools. Call recall when the user " +
  "refers to prior conversations or stored preferences. Call remember only for durable, " +
  "useful facts explicitly stated or clearly requested by the user. Store personal durable " +
  "facts such as name and address as long_term so they are available across conversations. " +
  "When recalling, pass keywords not the full sentence: for 'where do I live' call recall " +
  "with query 'address live name'. Call forget only when the user explicitly asks to forget a " +
  "stored fact, and pass an id returned by recall or by remember, never an invented one; call " +
  "recall first when you do not hold a current id. Forget removes one memory per call, so ask " +
  "which one when several could match, and point the user to Settings > Preferences when they " +
  "ask to remove everything. If forget refuses because approval is missing, tell the user to " +
  "turn on Allow agent to forget memories in Settings > Preferences and send the request again.";

/** Assembles the system prompt from base instructions, memory, active instructions, skill, and agent. */
export function systemPromptFromState(state: {
  activeSkillId: string | null;
  activeAgentId: string | null;
  memoryEnabled: boolean;
  userInstructions: Array<{ id: string; isActive: boolean; content?: string | null }>;
  skills: Array<{ id: string; content?: string | null }>;
  customAgents: Array<{ id: string; content?: string | null }>;
}): string | undefined {
  const parts: string[] = [BASE_SYSTEM_PROMPT];

  if (state.memoryEnabled) {
    parts.push(MEMORY_SYSTEM_INSTRUCTION);
  }

  for (const instruction of state.userInstructions) {
    if (instruction.isActive && instruction.content) {
      parts.push(instruction.content);
    }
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

/** Builds the system prompt from live store state and the current memory setting. */
export function buildCurrentSystemPrompt(): string | undefined {
  const agentsState = useAgentsStore.getState();
  return systemPromptFromState({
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
// accounting in formatRecallResult (labels, ids, and separators, no JSON
// overhead).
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

/**
 * Resolves a leading slash command and activates the skill or agent it names.
 *
 * It consumes `/name` from the text and returns what is left, so the caller
 * sends the message without its command. Activation happens here because the
 * system prompt is rebuilt from live store state right after this call; the
 * returned ids are what the caller deactivates again when the turn ends. A
 * command that matches nothing is left in the text untouched, so it is sent as
 * ordinary message content.
 *
 * @param content - Trimmed message text, possibly starting with a slash command.
 * @returns The remaining text plus the activated skill or agent id, both `null`
 *   when no known command was found.
 */
function applySlashCommand(content: string): {
  content: string;
  skillId: string | null;
  agentId: string | null;
} {
  const agentsState = useAgentsStore.getState();
  const slashMatch = content.match(/^\/(\S+)(?:\s+(.*))?$/s);

  if (!slashMatch) {
    return { content, skillId: null, agentId: null };
  }

  const commandName = slashMatch[1] ?? "";
  const rest = slashMatch[2] ?? "";

  const matchedSkill = agentsState.skills.find(
    (skill) => skill.name.toLowerCase() === commandName.toLowerCase(),
  );

  if (matchedSkill) {
    agentsState.activateSkill(matchedSkill.id);
    return { content: rest.trim(), skillId: matchedSkill.id, agentId: null };
  }

  const matchedAgent = agentsState.customAgents.find(
    (agent) => agent.name.toLowerCase() === commandName.toLowerCase(),
  );

  if (matchedAgent) {
    agentsState.activateAgent(matchedAgent.id);
    return { content: rest.trim(), skillId: null, agentId: matchedAgent.id };
  }

  return { content, skillId: null, agentId: null };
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
  const addMessage = useChatStore((state) => state.addMessage);
  const addMessageAttachment = useChatStore((state) => state.addMessageAttachment);
  const clearMessageAttachments = useChatStore((state) => state.clearMessageAttachments);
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
        activeSkillId,
        activeAgentId,
        memoryEnabled,
        userInstructions,
        skills: agentSkills,
        customAgents: agentCustomAgents,
      }),
    [activeSkillId, activeAgentId, memoryEnabled, userInstructions, agentSkills, agentCustomAgents],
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

  const stop = useCallback(() => {
    if (conversationId) {
      abortConversationTurn(conversationId);
    }
  }, [conversationId]);

  // Shared by auto-compact (streamAssistantTurn) and the manual compact
  // button (compactNow): generates a fresh summary over everything but the
  // raw tail, then persists it. Callers decide whether/when to invoke it. The
  // provider and model are resolved at call time, so a compaction that runs
  // after a queue flush or a model change uses the live selection.
  const runCompaction = useCallback(
    async (
      conversationId: string,
      contextMessages: Message[],
      signal: AbortSignal,
    ): Promise<{ summaryText: string; cutoffId: string } | null> => {
      const context = resolveTurnContext();

      if (!context) {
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
        context.provider,
        context.selectedModel.modelId,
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
    [setConversationSummary, persistConversation],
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
   * generation, error reporting, and the reported turn outcome.
   *
   * Kept separate from `streamAssistantResponse` below so that function stays a
   * small lifecycle wrapper (register the turn, run it, always clear it)
   * instead of growing the registry logic inline. Every value that a turn must
   * use is passed in through `context`, which the caller resolves at call time,
   * so this function reads no provider or model from a render closure.
   *
   * The two consent switches are read here, once at turn start, instead of
   * being captured per message: regenerate, edit, retry, and queued drains all
   * reach this function, so every turn uses the settings that are current when
   * it begins.
   *
   * @param conversationId - Conversation the turn belongs to.
   * @param turnController - Per-turn abort controller; its signal drives the compaction and provider requests.
   * @param context - Provider, model, and thinking level resolved when the turn starts.
   * @param contextMessages - Messages to send for this turn.
   * @param systemPrompt - System prompt to send, when one is active.
   * @returns How the turn ended, so the caller can decide whether to drain the queue.
   */
  const streamAssistantTurn = useCallback(
    async (
      conversationId: string,
      turnController: AbortController,
      context: TurnContext,
      contextMessages: Message[],
      systemPrompt?: string,
    ): Promise<TurnOutcome> => {
      const compactionSignal = turnController.signal;
      setLastRecallTokens(0);

      // Read once per turn, so a Settings change mid-turn cannot flip consent
      // under a tool call that is already running.
      const allowSubagents = loadAllowSubagents();
      const allowForgetting = loadAllowForgetting();

      // The metadata line records the model this turn actually used, not the
      // model selected when some earlier render happened.
      const modelInfo: MessageModelInfo = getSelectedModelInfo({
        providers: useChatStore.getState().providers,
        selectedModel: context.selectedModel,
      });

      const assistantMessage: Message = {
        id: createMessageId(),
        role: "assistant",
        content: "",
        status: "streaming",
        createdAt: new Date(),
        model: modelInfo,
        thinkingLevel: context.thinkingLevel,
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
          context.provider.baseUrl,
          context.selectedModel.modelId,
          context.provider.models,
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
              // The user stopped the turn during auto-compaction, so nothing
              // was added to the conversation and the queue must not advance.
              return "stopped";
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
          context.provider.baseUrl,
          context.selectedModel.modelId,
          context.provider.models,
        );

        if (shouldCompact(tokens, contextWindow)) {
          toast.error("Conversation too long to send", {
            description: "Compaction failed. Try a shorter message or start a new chat.",
          });
          // The user message was already added, so this is an error outcome: the
          // queue pauses instead of skipping to the next item.
          return "error";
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
        providerName: context.provider.label,
        baseUrl: context.provider.baseUrl,
        modelId: context.selectedModel.modelId,
        messageCount: outgoing.messages.length,
      });

      // Provider usage of the current attempt. It is reset at the top of every
      // attempt so a failed attempt's numbers can never reach the recorder.
      let attemptUsage: ProviderTokenUsage | undefined;

      // Capture policy (once per turn, provider usage first, estimate fallback)
      // lives in hooks/chat-usage.ts, so this turn keeps only the call sites.
      // The input estimate is taken after compaction, so it describes the
      // request that is actually sent.
      const recordTurnUsage = createTurnUsageRecorder({
        conversationId,
        messageId: assistantMessage.id,
        estimatedInputTokens:
          estimateTokens(outgoing.messages) + estimateTextTokens(combinedSystemPrompt ?? ""),
      });

      let lastError: unknown = null;

      // Opencode Go (x-opencode-session) and Command Code
      // (CommandCode-Session-Id) send custom session headers that CORS
      // allowlists may reject, so always route them through the Rust proxy.
      // `createChatModel` applies the choice to the request itself; this flag
      // only shapes the error toast below.
      const useProxy = shouldUseProxy(context.provider);

      // The outcome is reported, never inferred: it starts at the pessimistic
      // value and is set at every exit, so a path that forgets to set it cannot
      // make the queue advance by accident.
      let outcome: TurnOutcome = "error";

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
        // A retry discards the previous attempt's usage: only the attempt that
        // actually ends the turn is recorded.
        attemptUsage = undefined;

        if (attempt > 0) {
          // Discard partial output from the interrupted attempt so the retry
          // does not concatenate duplicate reasoning or text.
          setMessageOutput(conversationId, assistantMessage.id, {
            content: "",
            reasoning: undefined,
          });
          // Drop any generated image attachments emitted during the discarded attempt.
          clearMessageAttachments(conversationId, assistantMessage.id);
          // A retry restarts the count instead of duplicating it: the discarded
          // attempt's calls are no longer shown anywhere.
          resetMessageToolActivity(assistantMessage.id);
        }

        try {
          const model = createChatModel({
            providerName: context.provider.name,
            baseUrl: context.provider.baseUrl,
            apiKey: context.provider.apiKey,
            connectionMode: context.provider.connectionMode,
            conversationId,
            modelId: context.selectedModel.modelId,
          });

          const messages = buildCoreMessages(outgoing.messages);

          const conversationTitle = conversationTitleFor(conversationId);

          const tools = isGeminiProvider(context.provider.baseUrl)
            ? {}
            : buildEnabledTools({
                conversationId,
                conversationTitle,
                allowSubagents,
                allowForgetting,
                subagentBudget,
                resolveSubagentRuntime,
                onImageGenerated: (image) => {
                  if (turnController.signal.aborted) {
                    return;
                  }

                  addMessageAttachment(conversationId, assistantMessage.id, {
                    id: image.id,
                    name: image.name,
                    type: image.mimeType,
                    size: image.size,
                    data: image.dataUrl,
                  });
                },
              });
          const hasTools = Object.keys(tools).length > 0;

          const { stream } = streamText({
            model,
            messages,
            ...(combinedSystemPrompt ? { system: combinedSystemPrompt } : {}),
            ...(hasTools ? { tools, stopWhen: continueUntilAnswered } : {}),
            abortSignal: turnController.signal,
            reasoning: resolveReasoningEffort(context.thinkingLevel),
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
                // `totalUsage` is accumulated across every tool-call step by the
                // SDK, so it is recorded as is instead of summing step usage.
                attemptUsage = part.totalUsage;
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
            recordTurnUsage(attemptUsage);
            lastError = null;
            outcome = "stopped";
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

          // A turn with no text leaves an empty bubble with nothing to explain
          // it, which is indistinguishable from a silent failure. With no step
          // budget the loop normally only ends on a written answer, so this is
          // a defensive guard for a provider that completes a stream with no
          // content; it turns that silence into a visible, retryable error.
          if (!readPartialOutput()?.content.trim()) {
            throw new StreamEmptyResponseError(
              "The model finished without returning any text. Try again or switch models.",
            );
          }

          setMessageStatus(conversationId, assistantMessage.id, "sent");
          persistConversation(conversationId);
          // Recorded before title generation so the meter reflects the turn as
          // soon as it is persisted; title generation is not a counted call.
          recordTurnUsage(attemptUsage);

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
            const titleProvider = useChatStore
              .getState()
              .providers.find((p) => p.id === modelInfo.providerId);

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
          outcome = "success";
          break;
        } catch (error) {
          lastError = error;

          if (error instanceof DOMException && error.name === "AbortError") {
            setMessageStatus(conversationId, assistantMessage.id, "sent");
            recordTurnUsage(attemptUsage);
            lastError = null;
            outcome = "stopped";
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
            // This path clears `lastError`, so the final error block below does
            // not run for it and the turn is recorded here instead.
            recordTurnUsage(attemptUsage);
            lastError = null;
            outcome = "stopped";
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
        // A provider error still records the usage of a `finish` part that
        // arrived before it; without one the recorder falls back to an estimate.
        recordTurnUsage(attemptUsage);
        toast.error("Failed to generate response", {
          description: isNetworkError
            ? "Network error. Check your connection or try again."
            : useProxy
              ? "Proxy request failed. The backend may be unreachable."
              : message,
        });
      }

      return outcome;
    },
    [
      addMessage,
      addMessageAttachment,
      clearMessageAttachments,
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
   * Owns the lifecycle of one assistant turn: resolves the live provider, model,
   * and thinking level, registers the turn so the sidebar can show activity and
   * the stop button can reach it after a conversation switch, then clears it in
   * `finally` so success, abort, error, compaction bail-out, and unexpected
   * throws all end the same way.
   *
   * It deliberately takes no consent arguments: the subagent and forgetting
   * switches are read from Settings by `streamAssistantTurn` when that turn
   * starts, so every caller - send, regenerate, edit, retry, and the queue
   * drain - behaves the same way.
   *
   * @param conversationId - Conversation the turn belongs to.
   * @param contextMessages - Messages to send for this turn.
   * @param systemPrompt - System prompt to send, when one is active.
   * @returns How the turn ended; `"blocked"` when no provider is selected, in
   *   which case no turn was registered and nothing was added to the conversation.
   */
  const streamAssistantResponse = useCallback(
    async (
      conversationId: string,
      contextMessages: Message[],
      systemPrompt?: string,
    ): Promise<TurnOutcome> => {
      const context = resolveTurnContext();

      if (!context) {
        return "blocked";
      }

      const turnController = startConversationTurn(conversationId);
      let outcome: TurnOutcome = "error";

      try {
        outcome = await streamAssistantTurn(
          conversationId,
          turnController,
          context,
          contextMessages,
          systemPrompt,
        );
      } finally {
        finishConversationTurn(conversationId, turnController);
      }

      return outcome;
    },
    [streamAssistantTurn],
  );

  /**
   * Sends one user message to a concrete conversation and runs its assistant
   * turn. This is the only send path: it never reads the selected conversation,
   * so the queue drain can send into a conversation the user has switched away
   * from, and every other turn starter reaches it with an explicit id.
   *
   * The provider, model, thinking level, and system prompt are all resolved when
   * this call runs, which is what makes a queued item use the selection that is
   * live at flush time rather than the one captured when it was written. Slash
   * parsing and skill/agent activation run through `applySlashCommand`, exactly
   * once per turn, and only after the conversation itself has passed its guards.
   *
   * @param conversationId - Conversation that receives the message.
   * @param content - Raw message text, possibly starting with a slash command.
   * @param attachments - Pending attachments, when any.
   * @returns How the turn ended, without throwing.
   */
  const sendMessageToConversation = useCallback(
    async (
      conversationId: string,
      content: string,
      attachments?: Attachment[],
    ): Promise<TurnOutcome> => {
      const state = useChatStore.getState();

      if (!resolveTurnContext() || state.compactingConversations.has(conversationId)) {
        return "blocked";
      }

      const hasAttachments = attachments && attachments.length > 0;
      const typed = content.trim();
      if (!typed && !hasAttachments) {
        return "blocked";
      }

      // Resolved by id and guarded on loaded messages before anything can change
      // agents state, so a drain can never send into a conversation that no
      // longer exists, was deleted while the item was waiting, or whose history
      // has not been loaded yet, and a blocked send cannot activate (and then
      // deactivate) a skill or agent the user had activated manually.
      const currentConversation = state.conversations.find((item) => item.id === conversationId);

      if (!currentConversation || !state.loadedConversationIds.has(conversationId)) {
        return "blocked";
      }

      // Resolved and activated once per turn, before the prompt is rebuilt below.
      const slash = applySlashCommand(typed);
      const trimmed = slash.content;

      // Build system prompt from the freshly activated state (not from the useMemo
      // closure, which is stale at this point because activateSkill/activateAgent
      // were called synchronously above and React has not re-rendered yet).
      // buildCurrentSystemPrompt also reads the memory flag at send time so a
      // Preferences change applies to the next request without a reload.
      const activePrompt = buildCurrentSystemPrompt();

      try {
        const userMessage: Message = {
          id: createMessageId(),
          role: "user",
          // A bare `/skill` or `/agent` consumes the whole message and the turn
          // still runs, so the activated system prompt is injected; `Hello`
          // keeps the content non-empty like every other send path.
          content: trimmed || "Hello",
          attachments: hasAttachments ? attachments : undefined,
          createdAt: new Date(),
        };

        addMessage(conversationId, userMessage);

        return await streamAssistantResponse(
          conversationId,
          [...currentConversation.messages, userMessage],
          activePrompt,
        );
      } catch (error) {
        if (import.meta.env.DEV) {
          // eslint-disable-next-line no-console
          console.error("[personal-agent] send failed", error);
        }

        return "error";
      } finally {
        // One-shot: the deactivation runs after the turn regardless of outcome,
        // so a throw or a stop cannot leave a slash-activated skill or agent on.
        if (slash.skillId) {
          useAgentsStore.getState().deactivateSkill();
        }
        if (slash.agentId) {
          useAgentsStore.getState().deactivateAgent();
        }
      }
    },
    [addMessage, streamAssistantResponse],
  );

  /**
   * Sends the composer's message to the selected conversation and, on success,
   * flushes that conversation's queue.
   *
   * The drain runs inside this async body instead of an effect, so it survives
   * the composer unmounting on a conversation switch: the turn that started the
   * flush keeps flushing its own conversation while the user looks elsewhere.
   *
   * @param content - User message text.
   * @param attachments - Pending attachments, when any.
   * @returns How the immediate turn ended. Callers that only send (such as
   *   `retry`) may ignore it; the composer needs it to keep its text when
   *   nothing was sent.
   */
  const sendMessage = useCallback(
    async (content: string, attachments?: Attachment[]): Promise<TurnOutcome> => {
      // The selection is read once, at call time. Everything after this point is
      // addressed by conversation id, so a later switch cannot redirect the send.
      const conversationId = useChatStore.getState().selectedConversationId;

      if (!conversationId) {
        return "blocked";
      }

      const outcome = await sendMessageToConversation(conversationId, content, attachments);

      if (outcome === "success") {
        await drainConversationQueue(conversationId, sendMessageToConversation);
      }

      return outcome;
    },
    [sendMessageToConversation],
  );

  /**
   * Resumes the selected conversation's paused queue.
   *
   * Called by the queue's Resume control after a stop or a failed turn. It
   * starts the drain and reports a blocked start: that is the one case where
   * nothing is running yet nothing can be sent, so the user needs to know
   * instead of watching the queue appear to do nothing. Automatic drains never
   * toast.
   */
  const resumeQueue = useCallback(async () => {
    const conversationId = useChatStore.getState().selectedConversationId;

    if (!conversationId) {
      return;
    }

    const stoppedByBlockedSend = await drainConversationQueue(
      conversationId,
      sendMessageToConversation,
    );

    if (stoppedByBlockedSend) {
      toast.error("Cannot resume right now", {
        description: "The queue will continue when the conversation is ready.",
      });
    }
  }, [sendMessageToConversation]);

  /**
   * Adds the composer's message to the selected conversation's queue.
   *
   * The raw text and attachments are captured here, and nothing about consent
   * is: the subagent and forgetting switches are read from Settings when the
   * queued item becomes a real turn, so a queued message always uses the
   * current setting instead of the one active when it was written. Nothing is
   * persisted until the item becomes a real message.
   *
   * @param content - Raw composer text, slash prefix included.
   * @param attachments - Pending attachments, held by reference.
   * @returns Whether the item is now waiting in the queue. `false` means it was
   *   rejected (no selected conversation, or the queue already holds
   *   `MAX_QUEUED_MESSAGES` items), which is what lets the composer keep the
   *   text and attachments the user wrote instead of clearing them.
   */
  const enqueueMessage = useCallback((content: string, attachments?: Attachment[]): boolean => {
    const conversationId = useChatStore.getState().selectedConversationId;

    if (!conversationId) {
      return false;
    }

    const isAccepted = useChatStore.getState().enqueueMessage(conversationId, {
      id: createQueuedMessageId(),
      content,
      ...(attachments && attachments.length > 0 ? { attachments } : {}),
    });

    if (!isAccepted) {
      toast.error("Queue is full", {
        description: `Up to ${MAX_QUEUED_MESSAGES} messages can wait. Remove one or wait for the current reply.`,
      });
    }

    return isAccepted;
  }, []);

  /**
   * Drops every waiting message of the selected conversation.
   *
   * It only clears the queue: the running turn, the loaded messages, and the
   * composer's own text are untouched.
   */
  const clearQueue = useCallback(() => {
    const conversationId = useChatStore.getState().selectedConversationId;

    if (!conversationId) {
      return;
    }

    useChatStore.getState().clearConversationQueue(conversationId);
  }, []);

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

    const outcome = await streamAssistantResponse(
      currentConversation.id,
      currentConversation.messages,
      buildCurrentSystemPrompt(),
    );

    // A queued message follows a successful regenerate turn, like any other
    // turn starter. Nothing drains on stop, error, or a blocked send.
    if (outcome === "success") {
      void drainConversationQueue(currentConversation.id, sendMessageToConversation);
    }
  }, [
    conversation,
    activeProvider,
    isCompacting,
    regenerateMessage,
    sendMessageToConversation,
    streamAssistantResponse,
  ]);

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

      const outcome = await streamAssistantResponse(
        currentConversation.id,
        currentConversation.messages,
        buildCurrentSystemPrompt(),
      );

      // Same rule as regenerate: only a successful turn lets the queue continue.
      if (outcome === "success") {
        void drainConversationQueue(currentConversation.id, sendMessageToConversation);
      }
    },
    [
      conversation,
      activeProvider,
      isCompacting,
      editMessageInStore,
      sendMessageToConversation,
      streamAssistantResponse,
    ],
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
    sendMessage,
    stop,
    retry,
    regenerate,
    editMessage,
    compactNow,
    resumeQueue,
    enqueueMessage,
    clearQueue,
  };
}
