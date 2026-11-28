/**
 * Stage of an in-flight assistant turn, used only for user-visible feedback
 * (the sidebar activity label). It is a UI hint, never a source of truth for
 * message content or status.
 */
export type ConversationActivityPhase = "thinking" | "streaming" | "tool";

/**
 * Ephemeral activity record for one conversation with an in-flight turn.
 * Lives in memory only: it is never written to Turso or localStorage, and it
 * disappears with the page reload.
 */
export type ConversationActivity = {
  /** Epoch milliseconds at which the turn started. */
  startedAt: number;
  /** Latest observed stage of the turn; absent until the first stream part. */
  phase?: ConversationActivityPhase;
  /** Name of the tool the model is currently calling; only set while `phase` is `"tool"`. */
  toolName?: string;
};

/**
 * Structural setter contract for the transient slice.
 *
 * Declaring it as a type, instead of importing the concrete `useChatStore`
 * setter, keeps `chat-transient.ts` free of a runtime dependency on `chat.ts`
 * and makes an import cycle impossible.
 */
export type ChatTransientSet = (
  updater: (state: ChatTransientSlice) => Partial<ChatTransientSlice>,
) => void;

/**
 * Transient slice of the chat store: per-conversation turn activity keyed by
 * conversation id. A conversation has an entry exactly while one of its turns
 * is in flight.
 */
export type ChatTransientSlice = {
  conversationActivity: Record<string, ConversationActivity>;
  /**
   * Sets or clears the activity entry for one conversation.
   *
   * @param conversationId - Conversation whose activity changed.
   * @param activity - New activity, or `null` to delete the entry so no stale
   *   key (and therefore no stale spinner) can survive a finished turn.
   */
  setConversationActivity: (conversationId: string, activity: ConversationActivity | null) => void;
};
