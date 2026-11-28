/**
 * Outcome of one subagent approval request.
 *
 * - `approved`: the user clicked Approve in the dialog, or the `Auto-approve
 *   subagents` switch in Settings > Tool was on when the turn started.
 * - `denied`: the user clicked Deny, pressed Escape, or closed the dialog.
 * - `cancelled`: the parent turn stopped, or the conversation was deleted, so
 *   nobody can decide anymore.
 */
export type SubagentApprovalDecision = "approved" | "denied" | "cancelled";

/**
 * Where an approval decision came from, used only for development logging so a
 * reviewer can prove a bypass came from the Settings switch.
 */
export type SubagentApprovalSource = "dialog" | "turn-flag" | "abort";

/**
 * One pending approval shown in the dialog.
 *
 * This is the untrusted, display-only payload: `task` is model-written text and
 * is rendered as plain text, never as Markdown or HTML. Nothing here is
 * persisted; a reload drops the queue and the parent stream together.
 */
export type SubagentApprovalRequest = {
  /** Unique id of this request, used to resolve it exactly once. */
  id: string;
  /** Source conversation the spawn belongs to. */
  conversationId: string;
  /** Source conversation title, so a background request is unambiguous. */
  conversationTitle: string;
  /** Exact task the parent model wants to delegate, as written by the model. */
  task: string;
  /** Provider the nested call would use. */
  providerName: string;
  /** Model the nested call would use. */
  modelName: string;
  /**
   * Epoch milliseconds when the request arrived.
   *
   * Informational only, for diagnostics: the queue is ordered by array position,
   * not by this value.
   */
  requestedAt: number;
};

/**
 * One queued approval together with the resolver of the promise its caller is
 * awaiting.
 *
 * `signal` and `onAbort` are kept so the abort listener can be removed when the
 * request settles, whichever way it settles.
 */
export type PendingApproval = {
  /** Display and identity payload of the request. */
  request: SubagentApprovalRequest;
  /** Resolves the awaiting `requestSubagentApproval` promise exactly once. */
  resolve: (decision: SubagentApprovalDecision) => void;
  /** Parent turn abort signal this request listens to, when one was supplied. */
  signal?: AbortSignal;
  /** Listener removed from `signal` when the request settles. */
  onAbort?: () => void;
};

/**
 * Minimal request details carried by development approval logging.
 *
 * It deliberately holds only the conversation id and the task length, so the
 * task text can never reach a log line.
 */
export type SubagentApprovalLogDetails = {
  /** Conversation the request belongs to. */
  conversationId: string;
  /** Number of characters in the task text. */
  taskChars: number;
};

/**
 * Input of {@link requestSubagentApproval}.
 *
 * `signal` is the parent turn's abort signal: aborting the turn cancels the
 * pending request, so an abandoned dialog can never keep a run waiting.
 */
export type SubagentApprovalInput = {
  /** Source conversation id. */
  conversationId: string;
  /** Source conversation title shown in the dialog. */
  conversationTitle: string;
  /** Exact task to display. */
  task: string;
  /** Provider that would run the nested call. */
  providerName: string;
  /** Model that would run the nested call. */
  modelName: string;
  /** Parent turn abort signal. */
  signal?: AbortSignal;
};
