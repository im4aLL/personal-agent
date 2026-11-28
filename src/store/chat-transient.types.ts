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
 * Settlement state of one tool call, exactly as reported by the AI SDK stream.
 *
 * Most tool `execute` functions return `{ error }` objects instead of throwing,
 * so a failed HTTP call usually settles as `"succeeded"` with an error-shaped
 * output. Only thrown or validation failures arrive as `tool-error` and become
 * `"failed"`. The UI shows what the SDK reported, never what the tool meant.
 *
 * `"interrupted"` is the one status the stream never reports: it is set when the
 * turn ends while the call is still running (the user stopped it, the stream
 * errored terminally, or retries were exhausted), so no call can keep spinning
 * forever.
 */
export type ToolCallStatus = "running" | "succeeded" | "failed" | "interrupted";

/**
 * One model-requested tool call inside a single assistant turn.
 * Memory-only: never persisted, and gone with the page reload.
 */
export type ToolCallActivity = {
  /** Provider-assigned id used to match the settling `tool-result` / `tool-error` part. */
  toolCallId: string;
  /** Raw tool name as reported by the stream, e.g. `fetchUrl`. */
  toolName: string;
  /** Current settlement state of this call. */
  status: ToolCallStatus;
};

/**
 * Transient tool activity for one assistant message, keyed in the store by the
 * assistant message id. Never written to Turso or localStorage.
 */
export type MessageToolActivity = {
  /** Conversation owning the message, so conversation-level cleanup never needs messages loaded. */
  conversationId: string;
  /** Tool calls requested across every step of the turn, in arrival order. */
  calls: ToolCallActivity[];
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
 * Structural state reader contract for the transient slice.
 *
 * Mirrors {@link ChatTransientSet} so the slice can inspect current state for
 * decisions that must stay outside the state updater (a dev-only log of a
 * settlement that matched no call), without importing `chat.ts`.
 */
export type ChatTransientGet = () => ChatTransientSlice;

/**
 * Transient slice of the chat store.
 *
 * It has three concerns, all memory-only: per-conversation turn activity keyed
 * by conversation id (a conversation has an entry exactly while one of its
 * turns is in flight), per-assistant-message tool activity keyed by message id
 * (an entry exists for the rest of the session once the turn called a tool), and
 * the ids of conversations with a manual compaction in flight (an id is present
 * exactly for the duration of that compaction, whether or not a turn exists).
 */
export type ChatTransientSlice = {
  conversationActivity: Record<string, ConversationActivity>;
  messageToolActivity: Record<string, MessageToolActivity>;
  /**
   * Conversations whose manual compaction is currently running.
   *
   * Compaction is a real model call without a turn or a streaming message, so it
   * needs its own signal: this is the manual compaction window, set only by
   * `compactNow` and cleared when that compaction settles or fails, and when the
   * conversation is deleted. It is read by both the composer (to disable
   * sending) and the fork guard (to block copying a conversation whose summary
   * is about to change).
   */
  compactingConversations: Set<string>;
  /**
   * Sets or clears the activity entry for one conversation.
   *
   * @param conversationId - Conversation whose activity changed.
   * @param activity - New activity, or `null` to delete the entry so no stale
   *   key (and therefore no stale spinner) can survive a finished turn.
   */
  setConversationActivity: (conversationId: string, activity: ConversationActivity | null) => void;
  /**
   * Marks one conversation as compacting, or clears that mark.
   *
   * A write that would not change the set keeps state identity, so a repeated
   * call does not notify subscribers.
   *
   * @param conversationId - Conversation whose compaction window changed.
   * @param compacting - `true` when a manual compaction just started, `false`
   *   when it settled or failed.
   */
  setConversationCompacting: (conversationId: string, compacting: boolean) => void;
  /**
   * Records a model-requested tool call for one assistant turn.
   *
   * Idempotent: a repeated `toolCallId` updates the existing entry instead of
   * appending, so a duplicated stream part cannot inflate the count.
   *
   * @param messageId - Assistant message the turn belongs to.
   * @param conversationId - Conversation owning that message.
   * @param toolCallId - Provider-assigned id of the call.
   * @param toolName - Raw tool name as reported by the stream.
   */
  startToolCall: (
    messageId: string,
    conversationId: string,
    toolCallId: string,
    toolName: string,
  ) => void;
  /**
   * Settles one tool call of an assistant turn.
   *
   * A no-op for an unknown message or call id, so a `tool-result` that arrives
   * without a matching `tool-call` cannot create orphan state.
   *
   * @param messageId - Assistant message the turn belongs to.
   * @param toolCallId - Provider-assigned id of the call being settled.
   * @param status - Settlement state reported by the stream.
   */
  settleToolCall: (messageId: string, toolCallId: string, status: ToolCallStatus) => void;
  /**
   * Finalizes every still-running call of an assistant turn as `"interrupted"`.
   *
   * Called once a turn ends, so a call whose settlement part never arrives - the
   * user pressed Stop mid-tool, the stream failed, or retries were exhausted -
   * cannot leave a spinner and a `Running` label in the bubble for the rest of
   * the session. Settled calls are left untouched, and a message with no running
   * call keeps state identity.
   *
   * @param messageId - Assistant message whose turn just ended.
   */
  interruptRunningToolCalls: (messageId: string) => void;
  /**
   * Restarts the tool counts of one assistant message on a retry.
   *
   * Same effect as {@link ChatTransientSlice.clearMessageToolActivity}, named
   * for the retry path where the previous attempt's calls are discarded rather
   * than removed with a message.
   *
   * @param messageId - Assistant message being retried.
   */
  resetMessageToolActivity: (messageId: string) => void;
  /**
   * Drops the tool activity of one assistant message that no longer exists.
   *
   * Deleting a missing entry is a no-op that keeps state identity.
   *
   * @param messageId - Removed or replaced assistant message id.
   */
  clearMessageToolActivity: (messageId: string) => void;
  /**
   * Drops every tool activity entry belonging to one conversation.
   *
   * Reads `conversationId` from the entries themselves, so it does not depend
   * on the conversation's messages being loaded.
   *
   * @param conversationId - Removed conversation id.
   */
  clearConversationToolActivity: (conversationId: string) => void;
};
