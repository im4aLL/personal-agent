import type { Attachment } from "#lib/types/chat";

/**
 * How one assistant turn ended, as decided by the send path itself.
 *
 * It is the only signal the queue drain reacts to, so the queue never infers a
 * turn result by watching `conversationActivity`.
 *
 * - `"success"`: the turn completed, so the drain may send the next item.
 * - `"stopped"`: the user stopped the turn (Stop, Escape, abort signal). The
 *   queue keeps its remaining items and waits for an explicit Resume.
 * - `"error"`: the provider failed after retries were exhausted, or the turn
 *   could not complete. The queue pauses instead of skipping ahead.
 * - `"blocked"`: nothing was sent or added to the conversation (no active
 *   provider, manual compaction running, empty content, or an unknown or
 *   unloaded conversation). The caller decides whether to requeue, and the
 *   drain reports this outcome to its own caller instead of showing a message
 *   itself.
 */
export type TurnOutcome = "success" | "stopped" | "error" | "blocked";

/**
 * Sends one queued item as a real turn for a concrete conversation.
 *
 * The drain supplies a conversation id, the raw composer text, and the captured
 * attachments, so it never depends on which conversation happens to be selected
 * when the item finally flushes. It supplies no consent: the subagent and
 * forgetting switches are read from Settings when the turn starts, exactly as
 * they are for a manually sent message.
 *
 * The reported outcome is the only signal the drain acts on, so a sender must
 * never throw its way out of a turn it could report.
 */
export type SendTurnFn = (
  conversationId: string,
  content: string,
  attachments?: Attachment[],
) => Promise<TurnOutcome>;
