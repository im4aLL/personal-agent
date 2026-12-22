import type { Tool } from "ai";
import type { ConnectionMode } from "#lib/providers";

/**
 * Read-only research capabilities a nested subagent run actually has.
 *
 * - `both`: `fetchUrl` and `webSearch` are registered.
 * - `search`: only `webSearch` is registered.
 * - `fetch`: only `fetchUrl` is registered.
 * - `none`: no web tool is registered, so the run reasons from its own knowledge.
 */
export type SubagentResearchCapability = "none" | "fetch" | "search" | "both";

/**
 * Parent state a subagent inherits, resolved at tool execution time.
 *
 * It is read through a getter (`resolveRuntime`) rather than captured when the
 * tool is created, so a provider or model change mid-turn applies to the next
 * spawn. It deliberately carries no conversation history, summary, or
 * attachments: a subagent gets the parent's system prompt plus its own task and
 * nothing else.
 */
export type SubagentRuntimeContext = {
  /** Provider identity passed to the SDK as the provider instance name. */
  providerName: string;
  /** OpenAI-compatible base URL of the active provider. */
  baseUrl: string;
  /** API key of the active provider. */
  apiKey: string;
  /** Whether the active provider must go through the Rust proxy. */
  connectionMode: ConnectionMode;
  /** Model id the parent turn is using. */
  modelId: string;
  /** Composer thinking level, mapped to a reasoning effort for the nested call. */
  thinkingLevel: string;
  /** Parent system prompt (base prompt plus active instruction, skill, and agent content). */
  systemPrompt: string;
};

/**
 * Input of one nested subagent run.
 *
 * `parentSignal` is the parent turn's abort signal, so stopping the parent turn
 * also cancels the nested request.
 */
export type SubagentRunOptions = {
  /** Self-contained task written by the parent model. */
  task: string;
  /** Source conversation, used for Opencode Go and Command Code session headers. */
  conversationId: string;
  /** Provider, model, thinking level, and system prompt inherited from the parent. */
  runtime: SubagentRuntimeContext;
  /** Parent turn abort signal, forwarded to the nested request. */
  parentSignal?: AbortSignal;
  /**
   * The read-only research tools the nested run may call, exactly as built by
   * `buildResearchTools` for the parent turn.
   *
   * The set is supplied by the caller instead of being rebuilt here, so the tool
   * description and the nested run can never disagree about what a subagent can
   * reach, even when a Settings toggle changes mid-turn.
   */
  researchTools: Record<string, Tool>;
};

/**
 * Successful subagent result: the report the parent folds into its answer.
 *
 * `truncated` marks a report that was cut down to the result token cap.
 */
export type SubagentReport = {
  /** Report text returned to the parent, already bounded. */
  report: string;
  /** Set when the report was truncated to the result token cap. */
  truncated?: boolean;
};

/**
 * Failed subagent result. Every failure path returns this shape instead of
 * throwing, so the parent turn keeps running and can answer without the report.
 */
export type SubagentFailure = {
  /** Human-readable failure reason handed back to the parent model. */
  error: string;
};

/** Result of one subagent run: a bounded report, or an error-shaped failure. */
export type SubagentResult = SubagentReport | SubagentFailure;

/**
 * Outcome of one subagent run, used only for the single development log line.
 *
 * - `completed`: the run produced a report.
 * - `empty`: the run finished but returned no text.
 * - `timeout`: the run hit {@link SUBAGENT_TIMEOUT_MS}.
 * - `cancelled`: the parent turn was aborted, including a signal that was
 *   already aborted before the nested call started.
 * - `rejected`: the task was rejected before any provider call, because it was
 *   empty or too large for the token budget.
 * - `failed`: the provider, SDK, or report shaping threw.
 */
export type SubagentRunOutcome =
  | "completed"
  | "empty"
  | "timeout"
  | "cancelled"
  | "rejected"
  | "failed";

/**
 * Per-run counters of one subagent run, filled in by the run itself.
 *
 * They exist so {@link runSubagent} can emit exactly one development log line
 * for every path, including the pre-flight rejections that never reach the
 * provider. Only the task length is recorded, never the task text.
 */
export type SubagentRunStats = {
  /** Final outcome of the run, set on every return path. */
  outcome: SubagentRunOutcome;
  /** Completed nested steps; `0` when the run never reached the provider. */
  stepCount: number;
  /** Total tokens the provider reported for the run; `0` when it never ran. */
  usedTokens: number;
  /** Whether the report was cut to the result cap, budget note included. */
  truncated: boolean;
  /** Characters in the trimmed task, so the log carries no task text. */
  taskChars: number;
};

/**
 * Cumulative subagent budget of one parent user turn.
 *
 * It is created once per turn in `streamAssistantTurn` and threaded into every
 * tool instance, including the instances rebuilt for the AI SDK's automatic
 * in-turn stream retries, so the cap counts the whole turn instead of one
 * attempt. `spawned` only ever grows: it is a budget, not a concurrency measure.
 */
export type SubagentTurnBudget = {
  /** Subagents started so far in this parent turn. */
  spawned: number;
};

/**
 * Options of {@link createSubagentTool}.
 *
 * `allowSubagents` is the `Auto-approve subagents` switch in Settings > Tool,
 * read once when the turn starts. It is the only way to skip the approval
 * dialog, and it is never derived from prompt text or model output.
 */
export type CreateSubagentToolOptions = {
  /** Source conversation id; always supplied by the tool registry. */
  conversationId?: string | null;
  /** Source conversation title shown in the approval dialog. */
  conversationTitle?: string;
  /** Whether the user auto-approves subagent runs in Settings > Tool. */
  allowSubagents?: boolean;
  /** Current nesting depth; the parent tool set runs at depth `0`. */
  depth?: number;
  /**
   * Cumulative budget of the current parent turn, shared by every tool instance
   * created for that turn. It is required so the per-turn cap can never silently
   * fall back to per-attempt semantics.
   */
  subagentBudget: SubagentTurnBudget;
  /**
   * The read-only research tools the nested run will actually have, so both the
   * tool description and the nested instruction describe them truthfully.
   *
   * This is the same object the registry built for the parent turn's research
   * tools, passed by reference so there is one source of truth.
   */
  researchTools: Record<string, Tool>;
  /**
   * Reads the parent provider, model, thinking level, and system prompt at
   * execution time.
   *
   * @returns The runtime to inherit, or `null` when no provider is available.
   */
  resolveRuntime: () => SubagentRuntimeContext | null;
};
