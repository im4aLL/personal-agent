/**
 * Creates an opaque, unique conversation id in the form
 * `conv-<epoch ms>-<random>`.
 *
 * The format is stable because ids are persisted as primary keys and are also
 * used as stable React keys and transient-state map keys. It lives in `lib`
 * (infrastructure) rather than the store so pure transformations such as
 * `store/chat-fork.ts` can mint ids without importing the store.
 *
 * @returns A new conversation id, unique per call.
 */
export function createConversationId(): string {
  return `conv-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

/**
 * Creates an opaque, unique message id in the form `msg-<epoch ms>-<random>`.
 *
 * Uniqueness is guaranteed by the random suffix even when several messages are
 * created within the same millisecond, which happens when a conversation is
 * copied (for example by forking).
 *
 * @returns A new message id, unique per call.
 */
export function createMessageId(): string {
  return `msg-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}
