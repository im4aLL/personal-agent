import { generateText } from "ai";
import type { Message, ProviderInfo } from "#lib/types/chat";
import { createChatModel } from "./chat-model";

const TITLE_PROMPT = `Summarize the user's first message into a very short, concise chat title (3-5 words). Respond with only the title text. Do not use quotes, punctuation, or explanations.`;

const SUMMARY_PROMPT = `Summarize this conversation so far. Preserve names, decisions, and unresolved questions. Be concise but keep concrete details a later reply might depend on.`;

/**
 * One LLM call, the sibling of `generateConversationSummary`, that turns
 * `firstUserMessage` into a short chat title on `provider` / `modelId` through
 * the shared `createChatModel` construction.
 *
 * It strips surrounding quotes and a trailing sentence punctuation from the
 * reply and throws when the result is empty, so the caller can keep the existing
 * title instead of persisting a blank one. `conversationId` only scopes the
 * Opencode Go and Command Code session headers.
 */
export async function generateConversationTitle(
  firstUserMessage: string,
  provider: ProviderInfo,
  modelId: string,
  conversationId: string,
): Promise<string> {
  const model = createChatModel({
    providerName: provider.name,
    baseUrl: provider.baseUrl,
    apiKey: provider.apiKey,
    connectionMode: provider.connectionMode,
    conversationId,
    modelId,
  });

  const { text } = await generateText({
    model,
    system: TITLE_PROMPT,
    messages: [{ role: "user", content: firstUserMessage }],
  });

  const title = text
    .trim()
    .replace(/^["']|["']$/g, "")
    .replace(/[.!?]$/, "")
    .trim();

  if (!title) {
    throw new Error("Empty title generated");
  }

  return title;
}

/**
 * One LLM call, reusing the same lightweight pattern as
 * `generateConversationTitle`. Summarizes `messages` (the portion of the
 * conversation being compacted, not the whole history) into prose to persist
 * as the conversation's `summary`.
 */
export async function generateConversationSummary(
  messages: Message[],
  provider: ProviderInfo,
  modelId: string,
  abortSignal: AbortSignal | undefined,
  conversationId: string,
): Promise<string> {
  const model = createChatModel({
    providerName: provider.name,
    baseUrl: provider.baseUrl,
    apiKey: provider.apiKey,
    connectionMode: provider.connectionMode,
    conversationId,
    modelId,
  });

  const conversationText = messages
    .filter((message) => message.role === "user" || message.role === "assistant")
    .map((message) => `${message.role}: ${message.content}`)
    .join("\n\n");

  const { text } = await generateText({
    model,
    system: SUMMARY_PROMPT,
    messages: [{ role: "user", content: conversationText }],
    maxOutputTokens: 2048,
    abortSignal,
  });

  const summary = text.trim();

  if (!summary) {
    throw new Error("Empty summary generated");
  }

  return summary;
}
