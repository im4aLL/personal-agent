import type { SubagentRuntimeContext, SubagentTurnBudget } from "#lib/subagent.types";

/**
 * Input of {@link buildEnabledTools}.
 *
 * `allowSubagents` is the composer's one-shot `Allow subagents` toggle captured
 * at send time. It defaults to `false`, and regenerate, edit, and retry never
 * pass it, so those turns prompt again.
 *
 * `allowForgetting` is the composer's one-shot `Allow forgetting` toggle,
 * captured at send time on the same terms: it defaults to `false`, and only the
 * turn the user approved carries it. Consent for one destructive action never
 * implies consent for the other, so the two flags travel independently.
 */
export type BuildEnabledToolsOptions = {
  /** Source conversation id, used by scoped memory tools and the Opencode Go session header. */
  conversationId?: string | null;
  /** Source conversation title shown in the subagent approval dialog. */
  conversationTitle?: string;
  /** Whether the user approved subagent runs for this turn; only `true` skips the dialog. */
  allowSubagents?: boolean;
  /**
   * Whether the user approved forgetting one memory for this turn.
   *
   * It is the composer's one-shot `Allow forgetting` toggle captured at send
   * time and the only approval path of the `forget` tool; regenerate, edit, and
   * retry never pass it, so those turns refuse again. It defaults to `false`.
   */
  allowForgetting?: boolean;
  /** Current nesting depth; `0` for a parent turn. */
  depth?: number;
  /**
   * Cumulative subagent budget of this parent turn.
   *
   * It is created once per turn by the caller and reused by every attempt, so the
   * per-turn cap also counts runs started by the AI SDK's automatic in-turn
   * stream retries. It is required so the cap can never silently fall back to
   * per-attempt semantics.
   */
  subagentBudget: SubagentTurnBudget;
  /**
   * Reads the parent provider, model, thinking level, and system prompt for a
   * subagent at execution time.
   *
   * @returns The runtime to inherit, or `null` when no provider is available.
   */
  resolveSubagentRuntime: () => SubagentRuntimeContext | null;
};
