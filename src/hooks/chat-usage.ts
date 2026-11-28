import { estimateTextTokens } from "#lib/context";
import { turnUsageFromEstimate, turnUsageFromProvider } from "#lib/usage";
import type { ProviderTokenUsage } from "#lib/usage.types";
import { useChatStore } from "#store/chat";
import type { TurnUsageRecorderOptions } from "./chat-usage.types";

/**
 * Estimates the output tokens of one assistant message from the store.
 *
 * It reads live state instead of a render closure because it runs at a terminal
 * path, after the stream has appended everything the user can see. Only the
 * visible content and the reasoning are counted: tool results and intermediate
 * steps of an interrupted multi-step turn are not represented, which is why the
 * record it feeds is labeled estimated.
 *
 * @param conversationId - Conversation the assistant message belongs to.
 * @param messageId - Assistant message whose output is estimated.
 * @returns Estimated output tokens, or `0` when the message or conversation is
 *   already gone (a deleted conversation, for example).
 */
function readEstimatedOutputTokens(conversationId: string, messageId: string): number {
  const state = useChatStore.getState();
  const conversation = state.conversations.find((item) => item.id === conversationId);
  const message = conversation?.messages.find((item) => item.id === messageId);

  if (!message) {
    return 0;
  }

  const contentTokens = estimateTextTokens(message.content);
  const reasoningTokens = estimateTextTokens(message.reasoning?.content ?? "");

  return contentTokens + reasoningTokens;
}

/**
 * Creates the usage recorder of one assistant turn.
 *
 * The returned function owns the capture policy: it writes at most once per
 * turn, prefers the provider's numbers, and falls back to the local estimator
 * for a stopped, failed, or usage-less turn. The once-only guard makes a second
 * terminal path harmless (an abort part followed by an `AbortError`, for
 * example) and keeps a retried attempt from recording twice.
 *
 * The store write is a single `recordTurnUsage` call, which adds the turn to the
 * app-session totals and associates it with its conversation while that
 * conversation still exists.
 *
 * @param options - Conversation, assistant message, and estimated input tokens.
 * @returns A recorder that accepts the usage of the attempt that ended the turn.
 */
export function createTurnUsageRecorder(
  options: TurnUsageRecorderOptions,
): (providerUsage: ProviderTokenUsage | undefined) => void {
  const { conversationId, messageId, estimatedInputTokens } = options;
  let hasRecorded = false;

  return (providerUsage) => {
    if (hasRecorded) {
      return;
    }

    hasRecorded = true;

    const providerTurn = turnUsageFromProvider(messageId, providerUsage);
    // The estimate reads live store state, so it stays behind the nullish
    // coalescing and is only computed when the provider reported nothing.
    const turn =
      providerTurn ??
      turnUsageFromEstimate(
        messageId,
        estimatedInputTokens,
        readEstimatedOutputTokens(conversationId, messageId),
      );

    useChatStore.getState().recordTurnUsage(conversationId, turn);

    // Development only: one line per finished turn with the exact numbers, so
    // the popover's rounded values can be compared against them.
    if (import.meta.env.DEV) {
      // eslint-disable-next-line no-console
      console.log(
        `[personal-agent] turn usage: input=${turn.inputTokens} output=${turn.outputTokens} total=${turn.totalTokens} source=${providerTurn ? "provider" : "estimate"} conversation=${conversationId}`,
      );
    }
  };
}
