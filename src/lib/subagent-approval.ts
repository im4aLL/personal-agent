import type {
  PendingApproval,
  SubagentApprovalDecision,
  SubagentApprovalInput,
  SubagentApprovalLogDetails,
  SubagentApprovalRequest,
  SubagentApprovalSource,
} from "./subagent-approval.types";

/**
 * Pending approvals in arrival order.
 *
 * The AI SDK can execute several tool calls in parallel, so several spawn
 * requests can arrive before the first is answered. The queue exposes only its
 * head to the dialog, which is why the user sees one task at a time, in request
 * order. Entries are removed before their promise resolves, so a request is
 * resolved exactly once and an unknown or stale id is always a no-op.
 */
const pending: PendingApproval[] = [];

/** React subscribers notified whenever the queue head changes. */
const listeners = new Set<() => void>();

/**
 * Cached snapshot for `useSyncExternalStore`.
 *
 * The snapshot must keep object identity while nothing changed, so it is only
 * rebuilt after a queue mutation.
 */
let snapshot: SubagentApprovalRequest | null = null;
let isSnapshotDirty = false;

/**
 * Creates the id of one approval request.
 *
 * @returns A process-unique id prefixed with `subagent-approval-`.
 */
function createApprovalId(): string {
  return `subagent-approval-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

/**
 * Logs one approval decision in development builds only.
 *
 * It never logs the task text: only the decision, where it came from, the
 * conversation id, and the task length. This is what makes it auditable that a
 * bypass came from the explicit turn toggle rather than a model or prompt
 * signal.
 *
 * @param decision - Outcome that was applied.
 * @param source - Path that produced the decision.
 * @param details - Conversation id and task length of the request.
 */
function logDecision(
  decision: SubagentApprovalDecision,
  source: SubagentApprovalSource,
  details: SubagentApprovalLogDetails,
): void {
  if (!import.meta.env.DEV) {
    return;
  }

  // eslint-disable-next-line no-console
  console.log(
    `[personal-agent] subagent approval: decision=${decision} source=${source} conversation=${details.conversationId} taskChars=${details.taskChars}`,
  );
}

/**
 * Marks the cached snapshot stale and notifies every subscriber.
 *
 * Always called after a queue mutation, so the dialog promotes to the next
 * request (or closes when the queue is empty) without polling.
 */
function notifyListeners(): void {
  isSnapshotDirty = true;

  for (const listener of listeners) {
    listener();
  }
}

/**
 * Removes and resolves one pending request exactly once.
 *
 * @param id - Request to settle.
 * @param decision - Outcome to report to the awaiting caller.
 * @param source - Path that produced the decision, for development logging.
 * @returns `true` when a request was settled, `false` for an unknown id.
 */
function settleApproval(
  id: string,
  decision: SubagentApprovalDecision,
  source: SubagentApprovalSource,
): boolean {
  const index = pending.findIndex((entry) => entry.request.id === id);

  if (index === -1) {
    return false;
  }

  const [entry] = pending.splice(index, 1);

  if (!entry) {
    return false;
  }

  if (entry.signal && entry.onAbort) {
    entry.signal.removeEventListener("abort", entry.onAbort);
  }

  logDecision(decision, source, {
    conversationId: entry.request.conversationId,
    taskChars: entry.request.task.length,
  });

  notifyListeners();
  entry.resolve(decision);

  return true;
}

/**
 * The pending approval the dialog should show.
 *
 * This is the head of the FIFO queue, or `null` when nothing is waiting.
 *
 * @returns The active request, or `null` when no approval is pending.
 */
export function getActiveSubagentApproval(): SubagentApprovalRequest | null {
  return pending[0]?.request ?? null;
}

/**
 * Snapshot of the active approval for `useSyncExternalStore`.
 *
 * @returns The same object identity until the queue head changes.
 */
export function getSubagentApprovalSnapshot(): SubagentApprovalRequest | null {
  if (isSnapshotDirty) {
    snapshot = getActiveSubagentApproval();
    isSnapshotDirty = false;
  }

  return snapshot;
}

/**
 * Subscribes to changes of the active approval.
 *
 * @param listener - Callback invoked after every queue mutation.
 * @returns Unsubscribe function; call it from the subscribing hook's cleanup.
 */
export function subscribeSubagentApprovals(listener: () => void): () => void {
  listeners.add(listener);

  return () => {
    listeners.delete(listener);
  };
}

/**
 * Queues one approval request and waits for the user's decision.
 *
 * The promise settles exactly once with `approved`, `denied`, or `cancelled`.
 * `signal` aborts the request as cancelled, which is how stopping the parent
 * turn closes its dialog. Nothing here is persisted and no request survives a
 * reload.
 *
 * This module is the only place that can mark a request approved; the tool
 * itself only reads the returned decision.
 *
 * @param input - Source conversation, task, provider/model, and optional abort signal.
 * @returns Decision applied to this request.
 */
export function requestSubagentApproval(
  input: SubagentApprovalInput,
): Promise<SubagentApprovalDecision> {
  const id = createApprovalId();

  const request: SubagentApprovalRequest = {
    id,
    conversationId: input.conversationId,
    conversationTitle: input.conversationTitle,
    task: input.task,
    providerName: input.providerName,
    modelName: input.modelName,
    requestedAt: Date.now(),
  };

  return new Promise<SubagentApprovalDecision>((resolve) => {
    const entry: PendingApproval = { request, resolve };

    if (input.signal) {
      const signal = input.signal;
      const onAbort = () => {
        cancelSubagentApproval(id, "cancelled");
      };

      entry.signal = signal;
      entry.onAbort = onAbort;
      signal.addEventListener("abort", onAbort);
    }

    pending.push(entry);
    notifyListeners();

    // An already-aborted turn must not leave a dialog on screen.
    if (input.signal?.aborted) {
      cancelSubagentApproval(id, "cancelled");
    }
  });
}

/**
 * Applies an explicit user decision from the approval dialog.
 *
 * Only `approved` and `denied` are accepted here: `cancelled` is reserved for
 * abort and conversation deletion, so no other path can borrow it.
 *
 * @param id - Request being decided.
 * @param decision - User decision; `approved` approves and `denied` denies.
 * @returns `true` when a pending request was settled.
 */
export function resolveSubagentApproval(
  id: string,
  decision: Exclude<SubagentApprovalDecision, "cancelled">,
): boolean {
  return settleApproval(id, decision, "dialog");
}

/**
 * Cancels a pending request without a user decision.
 *
 * Used by the parent turn abort and conversation deletion. Aborting a request
 * that is already settled is a no-op, so a late abort cannot overwrite a
 * decision the user already made.
 *
 * @param id - Request being cancelled.
 * @param decision - Cancellation outcome; `cancelled` unless a caller needs another value.
 * @returns `true` when a pending request was cancelled.
 */
export function cancelSubagentApproval(
  id: string,
  decision: SubagentApprovalDecision = "cancelled",
): boolean {
  return settleApproval(id, decision, "abort");
}

/**
 * Cancels every pending request of one conversation.
 *
 * Called when the source conversation is deleted, so a dialog can never outlive
 * the conversation it names.
 *
 * @param conversationId - Conversation whose pending requests are cancelled.
 */
export function cancelConversationApprovals(conversationId: string): void {
  const ids = pending
    .filter((entry) => entry.request.conversationId === conversationId)
    .map((entry) => entry.request.id);

  for (const id of ids) {
    cancelSubagentApproval(id, "cancelled");
  }
}

/**
 * Logs that the `Auto-approve subagents` Settings switch skipped the dialog.
 *
 * The bypass never creates an approval request, so this is the only audit trail
 * proving the skip came from the user's standing opt-in rather than from a
 * missing gate.
 *
 * @param details - Conversation id and task length of the skipped request.
 */
export function logSubagentTurnFlagApproval(details: SubagentApprovalLogDetails): void {
  logDecision("approved", "turn-flag", details);
}
