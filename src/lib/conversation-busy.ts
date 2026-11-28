import type { ConversationBusyInput } from "#lib/conversation-busy.types";
import type { Message } from "#lib/types/chat";

/**
 * Reports whether a conversation cannot be copied or exported right now.
 *
 * One predicate serves both conversation actions, so the header buttons and
 * their handlers cannot disagree about what "busy" means. A conversation is
 * busy while any of these hold:
 *
 * - A turn is in flight, including the thinking phase before any message
 *   content exists. Copying or exporting then would capture a partial turn.
 * - A manual compaction is running, so the transcript is about to lose history
 *   and gain a summary. A fork would copy history without that summary, and an
 *   export would document a transcript mid-rewrite.
 * - Its messages are still loading, because a copy or document built then would
 *   contain nothing.
 * - One of its loaded messages is still streaming, which is a second signal for
 *   the same turn.
 *
 * @param input - Transient store state fields the decision needs.
 * @param conversationId - Conversation being considered for a fork or export.
 * @param messages - Messages currently loaded for that conversation.
 * @returns `true` when the conversation must not be copied or exported.
 */
export function isConversationBusy(
  input: ConversationBusyInput,
  conversationId: string,
  messages: readonly Message[],
): boolean {
  if (input.conversationActivity[conversationId]) {
    return true;
  }

  if (input.compactingConversations.has(conversationId)) {
    return true;
  }

  if (input.messagesLoading.has(conversationId)) {
    return true;
  }

  return messages.some((message) => message.status === "streaming");
}
