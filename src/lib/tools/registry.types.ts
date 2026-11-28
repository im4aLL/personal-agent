import type { SubagentRuntimeContext, SubagentTurnBudget } from "#lib/subagent.types";

/**
 * Input of {@link buildEnabledTools}.
 *
 * `allowSubagents` is the composer's one-shot `Allow subagents` toggle captured
 * at send time. It defaults to `false`, and regenerate, edit, and retry never
 * pass it, so those turns prompt again.
 */
export type BuildEnabledToolsOptions = {
  /** Source conversation id, used by scoped memory tools and the Opencode Go session header. */
  conversationId?: string | null;
  /** Source conversation title shown in the subagent approval dialog. */
  conversationTitle?: string;
  /** Whether the user approved subagent runs for this turn; only `true` skips the dialog. */
  allowSubagents?: boolean;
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
