import type { SubagentRuntimeContext, SubagentTurnBudget } from "#lib/subagent.types";
import type { GeneratedImagePayload } from "./create-image.types";

/**
 * Input of {@link buildEnabledTools}.
 *
 * `allowSubagents` is the `Auto-approve subagents` switch in Settings > Tool,
 * read once when the turn starts. It defaults to `false`, so model-initiated
 * runs ask for approval in the dialog, and every turn starter - send, queued
 * drain, regenerate, edit, and retry - reads the setting the same way.
 *
 * `allowForgetting` is the `Allow agent to forget memories` switch in Settings >
 * Preferences, read at the same moment on the same terms: it defaults to
 * `false`, so the `forget` tool refuses until the user opts in. Permission for
 * one destructive action never implies permission for the other, so the two
 * flags travel independently.
 */
export type BuildEnabledToolsOptions = {
  /** Source conversation id, used by scoped memory tools and Opencode Go and Command Code session headers. */
  conversationId?: string | null;
  /** Source conversation title shown in the subagent approval dialog. */
  conversationTitle?: string;
  /** Whether the user auto-approves subagent runs in Settings; only `true` skips the dialog. */
  allowSubagents?: boolean;
  /**
   * Whether the user allows agent-initiated forgetting in Settings.
   *
   * It is the `Allow agent to forget memories` switch in Settings > Preferences,
   * read once at turn start, and the only approval path of the `forget` tool.
   * It defaults to `false`.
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
  /** Callback that attaches a generated image to the active assistant message outside LLM context. */
  onImageGenerated?: (image: GeneratedImagePayload) => void;
};
