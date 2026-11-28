import type { Attachment } from "#lib/types/chat";
import type { SessionTokenUsage, TurnTokenUsage } from "#lib/usage.types";

/**
 * One user message waiting in a conversation's send queue.
 *
 * The content is stored exactly as the composer produced it, slash prefix
 * intact, because slash parsing and skill/agent activation happen only when the
 * item becomes a real turn. The queue is memory only: an item is never written
 * to Turso or localStorage, it disappears on reload, and it reaches persistence
 * only when it is sent through the normal `addMessage` path.
 */
export type QueuedMessage = {
  /** Locally generated id used to remove and requeue the exact item. */
  id: string;
  /** Raw composer text, including a leading slash command if the user typed one. */
  content: string;
  /** Attachments captured at enqueue time, held by reference (no copy of `data`). */
  attachments?: Attachment[];
  /**
   * One-shot subagent consent captured when the item was enqueued, so a later
   * toggle change cannot retroactively approve an already queued message.
   * Required, not optional: `false` records that the composer had the opt-in
   * off at enqueue time, and the single construction site always writes it.
   */
  allowSubagents: boolean;
  /**
   * One-shot forgetting consent captured when the item was enqueued, so the
   * consent the user gave for this message travels with it and a later toggle
   * change cannot retroactively approve a destructive tool call.
   * Required, not optional: `false` records that the composer had the opt-in
   * off at enqueue time, and the single construction site always writes it.
   */
  allowForgetting: boolean;
};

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
 * State view of the transient slice plus the conversation rows it must observe.
 *
 * The usage actions need to know whether a conversation still exists before
 * writing its latest-turn record, so the slice reads the conversation list. Only
 * the ids are declared here, which keeps the module free of a dependency on the
 * `Conversation` type while still accepting the real store state.
 */
export type ChatTransientState = ChatTransientSlice & {
  /** Conversation rows currently in the store, read only for presence checks. */
  conversations: ReadonlyArray<{ id: string }>;
};

/**
 * Structural setter contract for the transient slice.
 *
 * Declaring it as a type, instead of importing the concrete `useChatStore`
 * setter, keeps `chat-transient.ts` free of a runtime dependency on `chat.ts`
 * and makes an import cycle impossible.
 */
export type ChatTransientSet = (
  updater: (state: ChatTransientState) => Partial<ChatTransientSlice>,
) => void;

/**
 * Structural state reader contract for the transient slice.
 *
 * Mirrors {@link ChatTransientSet} so the slice can inspect current state for
 * decisions that must stay outside the state updater (a dev-only log of a
 * settlement that matched no call), without importing `chat.ts`.
 */
export type ChatTransientGet = () => ChatTransientState;

/**
 * Transient slice of the chat store.
 *
 * It has five concerns, all memory-only: per-conversation turn activity keyed
 * by conversation id (a conversation has an entry exactly while one of its
 * turns is in flight), per-assistant-message tool activity keyed by message id
 * (an entry exists for the rest of the session once the turn called a tool), the
 * ids of conversations with a manual compaction in flight (an id is present
 * exactly for the duration of that compaction, whether or not a turn exists),
 * the per-conversation send queue (a key exists exactly while that
 * conversation has waiting messages), and the token usage of the latest turn
 * plus the app-session totals.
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
   * Waiting user messages per conversation, oldest first.
   *
   * The queue is memory only: it is never written to Turso or localStorage, it
   * disappears on reload, and it is dropped when its conversation is deleted.
   * A key exists only while that conversation has at least one waiting item, so
   * the map cannot accumulate empty arrays. Each conversation is capped at
   * `MAX_QUEUED_MESSAGES` items; items are counted, not bytes, and attachments
   * are held by reference rather than copied.
   */
  conversationQueues: Record<string, QueuedMessage[]>;
  /**
   * Usage of the latest finished assistant turn, per conversation.
   *
   * Keyed by conversation id so memory stays bounded to one record per
   * conversation, and carrying the message id so the meter can refuse a record
   * that belongs to an older assistant message. Memory only: never written to
   * Turso or localStorage, and gone with the page reload.
   */
  lastTurnUsage: Record<string, TurnTokenUsage>;
  /**
   * Token totals of every turn recorded since the app launched.
   *
   * One app-session-wide aggregate across conversations: it survives
   * conversation switching and returns to zero on reload because nothing is
   * persisted. Resettable without touching conversations or messages.
   */
  sessionTokenUsage: SessionTokenUsage;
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
  /**
   * Appends one message to a conversation's queue.
   *
   * Memory only, like the rest of the queue. The item is appended at the tail,
   * so a manual send always jumps ahead of it and a queued item is never
   * silently reordered.
   *
   * @param conversationId - Conversation that will receive the message.
   * @param message - Item to append.
   * @returns `false` without changing state when the queue already holds
   *   `MAX_QUEUED_MESSAGES` items, so the caller can tell the user it is full.
   */
  enqueueMessage: (conversationId: string, message: QueuedMessage) => boolean;
  /**
   * Removes one item from a conversation's queue by id.
   *
   * A missing conversation or id is a no-op that keeps state identity, and the
   * conversation key is deleted when its last item is removed.
   *
   * @param conversationId - Conversation owning the item.
   * @param messageId - Id of the item to remove.
   */
  removeQueuedMessage: (conversationId: string, messageId: string) => void;
  /**
   * Puts an item back at the head of a conversation's queue.
   *
   * Used when a drain was blocked before the turn could start. Idempotent: an
   * item whose id is already present is skipped, so a retried requeue cannot
   * duplicate it. Memory only.
   *
   * @param conversationId - Conversation that should retry the item.
   * @param message - Item to restore at the head.
   */
  requeueQueuedMessage: (conversationId: string, message: QueuedMessage) => void;
  /**
   * Records the usage of one finished assistant turn.
   *
   * Always adds the turn to `sessionTokenUsage`, and replaces
   * `lastTurnUsage[conversationId]` only while the conversation still exists, so
   * a turn that finishes after its conversation was deleted still counts its
   * spend but cannot resurrect a latest-turn record. Memory only: nothing here
   * reaches `saveMessage`, `saveConversation`, or any config key.
   *
   * @param conversationId - Conversation the turn belongs to.
   * @param usage - Recorded usage of the turn, one per finished turn.
   */
  recordTurnUsage: (conversationId: string, usage: TurnTokenUsage) => void;
  /**
   * Clears the app-session token totals.
   *
   * Leaves conversations, messages, and `lastTurnUsage` untouched: the latest
   * turn describes a real message, while the session total is the resettable
   * meter. A turn that finishes afterwards is added to the fresh totals.
   */
  resetSessionTokenUsage: () => void;
  /**
   * Drops the latest-turn record of one conversation.
   *
   * Called when the conversation is deleted, so no latest-turn row can outlive
   * it. Session totals are intentionally unchanged: spend already recorded is
   * kept. Deleting a missing key keeps state identity.
   *
   * @param conversationId - Deleted conversation id.
   */
  clearConversationTurnUsage: (conversationId: string) => void;
  /**
   * Drops a conversation's entire queue.
   *
   * Called when the conversation is deleted; a later drain cannot recreate the
   * queue because there is no message to send and no conversation to requeue
   * into. Memory only, so nothing else has to be cleaned up.
   *
   * @param conversationId - Conversation whose queue should be discarded.
   */
  clearConversationQueue: (conversationId: string) => void;
};
