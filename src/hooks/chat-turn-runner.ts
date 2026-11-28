import { useChatStore } from "#store/chat";
import { hasActiveConversationTurn } from "./chat-stream-lifecycle";
import type { SendTurnFn, TurnOutcome } from "./chat-turn-runner.types";

/**
 * Conversations whose queue is currently being drained.
 *
 * This is the double-drain guard, and it is the only module-level state the
 * queue adds. Four states could otherwise send one item twice, and each is
 * covered:
 *
 * - A double Resume click: the first call adds the id before its first await,
 *   so the second call returns immediately.
 * - Resume racing the tail of a turn: the drain also checks
 *   `hasActiveConversationTurn` on entry and before every send.
 * - A delete-then-blocked requeue: the blocked item is only restored when the
 *   conversation still exists, so a deleted conversation cannot regain a queue.
 * - A React StrictMode double mount: no drain is started from an effect, so a
 *   remount cannot start a second loop.
 */
const drainingConversations = new Set<string>();

/**
 * Sends a conversation's queued messages one turn at a time until the queue is
 * empty or a turn does not succeed.
 *
 * The loop reads the head of the queue from the live store on every iteration,
 * so an item enqueued while the drain is running is picked up in order. The head
 * is removed before it is sent, which is what makes a successful item disappear
 * exactly once; a blocked item is put back at the head instead.
 *
 * The queue is memory only. This function never writes to Turso or localStorage,
 * and a send only reaches persistence when it becomes a real message through the
 * normal store path.
 *
 * It returns on every outcome except `"success"`, so Stop, provider errors, and
 * blocked sends leave the remaining items in place for an explicit Resume. The
 * report is deliberately presentation-free: this module shows no toast, it only
 * tells the caller whether the stop was caused by a `"blocked"` send, so a
 * user-initiated resume can explain itself while an automatic drain stays
 * silent. An unexpected rejection is contained here instead of surfacing as an
 * unhandled rejection from a `void` call site.
 *
 * @param conversationId - Conversation whose queue should be drained.
 * @param send - Sends one item as a real turn and reports how it ended.
 * @returns `true` when the drain stopped because a send reported `"blocked"`,
 *   `false` for every other stop (empty queue, live turn, stop, or error).
 */
export async function drainConversationQueue(
  conversationId: string,
  send: SendTurnFn,
): Promise<boolean> {
  if (drainingConversations.has(conversationId) || hasActiveConversationTurn(conversationId)) {
    return false;
  }

  drainingConversations.add(conversationId);

  try {
    for (;;) {
      const head = useChatStore.getState().conversationQueues[conversationId]?.[0];

      if (!head) {
        return false;
      }

      // Re-checked on every iteration, not only on entry, so a Resume click
      // racing the tail of a turn cannot start a second concurrent turn.
      if (hasActiveConversationTurn(conversationId)) {
        return false;
      }

      useChatStore.getState().removeQueuedMessage(conversationId, head.id);

      const outcome: TurnOutcome = await send(conversationId, head.content, head.attachments, {
        allowSubagents: head.allowSubagents,
        allowForgetting: head.allowForgetting,
      });

      if (outcome === "success") {
        continue;
      }

      if (outcome !== "blocked") {
        return false;
      }

      const conversationExists = useChatStore
        .getState()
        .conversations.some((item) => item.id === conversationId);

      if (conversationExists) {
        useChatStore.getState().requeueQueuedMessage(conversationId, head);
      }

      // One report per blocked drain, not per item: the head keeps its place and
      // the caller decides whether this stop is worth a toast.
      if (import.meta.env.DEV) {
        // eslint-disable-next-line no-console
        console.log(
          `[personal-agent] queue drain blocked: conversation=${conversationId} requeued=${conversationExists}`,
        );
      }

      return true;
    }
  } catch (error) {
    if (import.meta.env.DEV) {
      // eslint-disable-next-line no-console
      console.error("[personal-agent] queue drain failed", error);
    }

    return false;
  } finally {
    drainingConversations.delete(conversationId);
  }
}
