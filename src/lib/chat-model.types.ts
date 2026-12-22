import type { ConnectionMode } from "#lib/providers";

/**
 * Reasoning effort level passed to the AI SDK for a model call.
 *
 * Mirrors the provider-level values the app exposes in the composer's thinking
 * selector: `off` maps to `none` so a provider is never asked to reason when the
 * user turned it off.
 */
export type ReasoningEffort = "none" | "low" | "medium" | "high";

/**
 * Everything needed to build one AI SDK language model for a stored provider.
 *
 * The connection details come from `useChatStore.providers`, while
 * `conversationId` scopes the Opencode Go and Command Code session headers and
 * therefore belongs to the call, not to the provider record.
 */
export type CreateChatModelOptions = {
  /** Provider identity passed to the SDK as the provider instance name. */
  providerName: string;
  /** OpenAI-compatible base URL, for example `https://api.openai.com/v1`. */
  baseUrl: string;
  /** Provider API key; an empty string is allowed for local providers. */
  apiKey: string;
  /** Whether this provider must go through the Rust proxy. */
  connectionMode: ConnectionMode;
  /** Conversation the call belongs to, used for Opencode Go and Command Code session headers. */
  conversationId: string;
  /** Model id requested from the provider. */
  modelId: string;
};
