import { cancelConversationApprovals } from "#lib/subagent-approval";
import { useChatStore } from "#store/chat";
import type { ConversationActivityPhase } from "#store/chat-transient.types";

/**
 * Abort controllers for in-flight turns, keyed by conversation id.
 *
 * Kept outside React state and outside the Zustand store on purpose: a
 * controller is not serializable state, replacing one must not re-render, and
 * a turn outlives the component instance that started it (switching
 * conversations does not cancel the previous turn).
 */
const activeTurns = new Map<string, AbortController>();

/**
 * Marks a turn as started for a conversation and returns its abort controller.
 *
 * Any controller already registered for the same conversation is aborted
 * first, so a conversation never accumulates two live turns and a stale turn
 * cannot keep running invisibly. This is a defensive guard: the UI prevents
 * starting a second turn in the same conversation.
 *
 * @param conversationId - Conversation the turn belongs to.
 * @returns Controller whose signal the caller passes to the provider stream.
 */
export function startConversationTurn(conversationId: string): AbortController {
  activeTurns.get(conversationId)?.abort();

  const controller = new AbortController();

  activeTurns.set(conversationId, controller);
  useChatStore.getState().setConversationActivity(conversationId, { startedAt: Date.now() });

  return controller;
}

/**
 * Ends a turn for a conversation and clears its activity entry.
 *
 * This is the single clearing path for turn activity while a turn is in flight;
 * callers invoke it from a `finally` so success, error, abort, and unexpected
 * throws all clear the indicator. The identity check keeps a superseded turn
 * from deleting a newer turn's registry entry or spinner.
 *
 * It also cancels any pending subagent approval of that conversation, so a turn
 * that ended abnormally cannot leave an orphaned approval dialog behind.
 *
 * @param conversationId - Conversation the turn belonged to.
 * @param controller - Controller returned by {@link startConversationTurn} for this turn.
 */
export function finishConversationTurn(conversationId: string, controller: AbortController): void {
  if (activeTurns.get(conversationId) !== controller) {
    return;
  }

  activeTurns.delete(conversationId);
  useChatStore.getState().setConversationActivity(conversationId, null);
  // A turn can end while a subagent approval is still waiting (a terminal
  // stream error, for example). That request belongs to a turn nobody is
  // driving anymore, so it is cancelled instead of leaving a dialog on screen
  // whose result has nowhere to go. A turn that finished normally has no
  // pending approval, which makes this a no-op.
  cancelConversationApprovals(conversationId);
}

/**
 * Aborts the in-flight turn of a conversation, if any.
 *
 * Activity is intentionally left untouched: the owning turn's `finally` clears
 * it, so a turn always clears its own activity even when the abort is requested
 * from elsewhere (stop button, conversation delete). Deleting a conversation
 * also clears its entry directly in the store, as an orphan guard for a turn
 * whose teardown never runs.
 *
 * @param conversationId - Conversation whose turn should be aborted.
 */
export function abortConversationTurn(conversationId: string): void {
  activeTurns.get(conversationId)?.abort();
}

/**
 * Reports whether a conversation currently has a registered turn.
 *
 * It answers "is a turn in flight" without aborting anything and without
 * writing activity, which is what the queue drain needs before it starts the
 * next item: a second turn must never run concurrently with a live one.
 *
 * @param conversationId - Conversation to inspect.
 * @returns `true` while that conversation has an active turn controller.
 */
export function hasActiveConversationTurn(conversationId: string): boolean {
  return activeTurns.has(conversationId);
}

/**
 * Records the current stage of an in-flight turn for the sidebar indicator.
 *
 * The write is guarded on the stored value, so a stream that produces hundreds
 * of deltas in the same phase touches the store only when the phase actually
 * changes. Like {@link finishConversationTurn}, it also checks controller
 * identity, so a stream part from a superseded turn cannot relabel the phase of
 * the turn that replaced it, and a part arriving after the turn ended cannot
 * create an activity entry on its own.
 *
 * @param conversationId - Conversation whose turn is progressing.
 * @param controller - Controller returned by {@link startConversationTurn} for this turn.
 * @param phase - Stage the turn has reached.
 * @param toolName - Tool being called; only meaningful when `phase` is `"tool"`.
 */
export function updateConversationTurnPhase(
  conversationId: string,
  controller: AbortController,
  phase: ConversationActivityPhase,
  toolName?: string,
): void {
  if (activeTurns.get(conversationId) !== controller) {
    return;
  }

  const current = useChatStore.getState().conversationActivity[conversationId];

  if (!current) {
    return;
  }

  const nextToolName = phase === "tool" ? toolName : undefined;

  if (current.phase === phase && current.toolName === nextToolName) {
    return;
  }

  useChatStore.getState().setConversationActivity(conversationId, {
    startedAt: current.startedAt,
    phase,
    ...(nextToolName ? { toolName: nextToolName } : {}),
  });
}
