/**
 * Structural view of the transient store state that decides whether a
 * conversation is busy.
 *
 * The fields are declared here instead of importing `ChatState`, so `lib`
 * modules can use the predicate without a `lib` -> `store` dependency. They are
 * structurally compatible with the transient slice - the same key names holding
 * compatible shapes - so a caller passes the store state through without mapping
 * it into a second shape. They are not literally typed as the slice's own field
 * types, which is why the activity record is widened to `unknown` values.
 */
export interface ConversationBusyInput {
  /** In-flight turn activity, keyed by conversation id. */
  conversationActivity: Readonly<Record<string, unknown>>;
  /** Conversations whose manual compaction is currently running. */
  compactingConversations: ReadonlySet<string>;
  /** Conversations whose messages are currently being loaded. */
  messagesLoading: ReadonlySet<string>;
}
