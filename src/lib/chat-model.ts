import { createOpenAICompatible } from "@ai-sdk/openai-compatible";
import type { LanguageModel } from "ai";
import { proxyFetch } from "#lib/ai";
import { buildRequestHeaders, shouldUseProxy } from "#lib/providers";
import type { CreateChatModelOptions, ReasoningEffort } from "./chat-model.types";

/**
 * Reasoning effort used for each thinking level offered by the composer.
 *
 * An unknown level falls back to `medium` rather than `none`, so a new level
 * that is added to the selector is never silently downgraded to no reasoning.
 */
const THINKING_TO_REASONING: Record<string, ReasoningEffort> = {
  off: "none",
  low: "low",
  medium: "medium",
  high: "high",
};

/**
 * Builds the one AI SDK language model this app uses for a stored provider.
 *
 * Every prompt path (`useChat`'s stream, conversation titles, conversation
 * summaries, and nested subagent runs) goes through this function so proxy and
 * header behavior cannot drift between them. Requests go through the Rust proxy
 * when `connectionMode` is `proxy` or the base URL is Opencode Go or Command
 * Code, and the provider session header is scoped to `conversationId`.
 *
 * @param options - Provider connection details, conversation scope, and model id.
 * @returns A language model that can be passed to `streamText` or `generateText`.
 */
export function createChatModel(options: CreateChatModelOptions): LanguageModel {
  const provider = createOpenAICompatible({
    name: options.providerName,
    baseURL: options.baseUrl,
    apiKey: options.apiKey,
    headers: buildRequestHeaders(options.baseUrl, options.conversationId),
    fetch: shouldUseProxy(options) ? proxyFetch : undefined,
  });

  return provider(options.modelId);
}

/**
 * Maps the composer's thinking level to the AI SDK reasoning effort.
 *
 * @param thinkingLevel - Stored thinking level, for example `off`, `low`, `medium`, or `high`.
 * @returns The matching reasoning effort; unknown levels fall back to `medium`.
 */
export function resolveReasoningEffort(thinkingLevel: string): ReasoningEffort {
  if (thinkingLevel === "off") {
    return "none";
  }

  return THINKING_TO_REASONING[thinkingLevel] ?? "medium";
}
