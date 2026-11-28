/**
 * One nested subagent run plus the policy constants and prompt strings that
 * describe it.
 *
 * It stays one cohesive module on purpose - a single nested run, its budget and
 * limit constants, and its prompt variants are read together whenever a limit or
 * a prompt changes - so it runs over the 300-line review trigger instead of
 * being fragmented into constants and prompts siblings.
 *
 * Two additions are deliberate and stay here for the same reason.
 * `resolveResearchCapability` is shared with the parent-facing tool description
 * in `tools/subagent.ts`, so the nested instruction and the description cannot
 * drift apart, and it belongs next to the instructions it selects. The
 * `runSubagent`/`executeSubagentRun` split with its `SubagentRunStats` record is
 * what makes exactly one DEV log line per run possible, including the pre-flight
 * rejections that never reach the provider.
 */
import { generateText, type StopCondition, type Tool, type ToolSet } from "ai";
import { createChatModel, resolveReasoningEffort } from "#lib/chat-model";
import { estimateTextTokens } from "#lib/context";
import type {
  SubagentResearchCapability,
  SubagentResult,
  SubagentRunOptions,
  SubagentRunStats,
} from "./subagent.types";

/**
 * Token allowance for one subagent run: estimated input plus output across the
 * whole nested run (system prompt, task, tool results, and every step).
 *
 * It is not the size of the report returned to the parent; that is bounded
 * separately by {@link SUBAGENT_RESULT_TOKEN_CAP}.
 *
 * This is a guard rail, not a limit a maintainer should expect to observe: the
 * task is capped at {@link SUBAGENT_TASK_MAX_CHARS} characters, `fetchUrl`
 * results are capped at 8,000 characters, and the run stops after
 * {@link SUBAGENT_MAX_STEPS} steps, so reaching 150k estimated tokens takes a
 * deliberately edited constant. Lower it temporarily to exercise the path.
 */
export const SUBAGENT_TOKEN_BUDGET = 150_000;

/** Token cap for the report handed back to the parent, about 8,000 characters. */
export const SUBAGENT_RESULT_TOKEN_CAP = 2_000;

/** Wall-clock limit for one nested run, covering every step and tool call. */
export const SUBAGENT_TIMEOUT_MS = 120_000;

/** Maximum steps (tool-calling turns) inside one nested run. */
export const SUBAGENT_MAX_STEPS = 4;

/**
 * Maximum subagents one parent turn may start, and maximum running at once
 * across the app. Both counters use this value; see `tools/subagent.ts`.
 */
export const SUBAGENT_MAX_PER_TURN = 5;

/** Maximum nesting depth; `1` means a subagent can never spawn another one. */
export const SUBAGENT_DEPTH = 1;

/** Maximum characters accepted for the task string of one spawn call. */
export const SUBAGENT_TASK_MAX_CHARS = 8_000;

/**
 * Role and output contract of every subagent run.
 *
 * It is appended after the parent system prompt, so an active custom
 * instruction, skill, or agent still shapes the output while these constraints
 * win last.
 */
export const SUBAGENT_SYSTEM_INSTRUCTION =
  "You are a focused subagent inside Personal Agent. You receive one self-contained task and " +
  "have no access to the parent conversation or its history. Do not ask questions back. Use only " +
  "the provided read-only tools. Finish with a concise report under 300 words that contains the " +
  "facts needed to complete the task, cites the URLs you used, and states clearly what you could " +
  "not verify.";

/**
 * Added when the nested run has both web search and URL fetching.
 *
 * The variants below are selected from the tools actually registered by the
 * registry, so a subagent is never told to search or fetch without the tool.
 */
export const SUBAGENT_RESEARCH_INSTRUCTION =
  "Research tools are available. Search first when the task needs current information, then " +
  "fetch the most promising URLs. Never guess a fact you could verify with one fetch.";

/**
 * Added when the nested run has only `webSearch`.
 *
 * It deliberately never mentions fetching, because that tool is not registered.
 */
export const SUBAGENT_SEARCH_INSTRUCTION =
  "A web search tool is available. Search when the task needs current information and cite the " +
  "URLs of the results you relied on. Never guess a fact you could verify with one search.";

/**
 * Added when the nested run has only `fetchUrl` and no web search.
 *
 * It deliberately omits the search step the subagent cannot perform.
 */
export const SUBAGENT_FETCH_INSTRUCTION =
  "A fetch tool is available. Fetch the most promising URLs the task provides and never guess a " +
  "fact you could verify with one fetch. If the task needs sources it did not name, report that " +
  "you could not search the web in this configuration.";

/** Appended to a report that was cut down to the result token cap. */
export const SUBAGENT_TRUNCATION_NOTE = "[Report truncated to the subagent result limit.]";

/**
 * Appended when the run stopped because it reached its token budget.
 *
 * Like the budget itself, this is a guard rail rather than an observable state
 * in normal use: the task, fetched pages, and step count are all small enough
 * that the default budget is not reached without lowering the constant.
 */
export const SUBAGENT_BUDGET_NOTE =
  "[Subagent stopped at its token budget; this report may be incomplete.]";

/**
 * Stops the nested tool loop when it runs out of steps or token budget.
 *
 * The budget is summed per completed step from `step.usage.totalTokens`, which
 * bounds the loop but lets a single step overshoot by its own output. That is
 * deliberate: a hard `maxOutputTokens` would also truncate reasoning.
 *
 * It is declared with an explicit type rather than inline so the predicate never
 * depends on inference from the `tools` property it is passed beside.
 */
const SUBAGENT_STOP_CONDITION: StopCondition<ToolSet> = ({ steps }) => {
  const usedTokens = steps.reduce((sum, step) => sum + (step.usage.totalTokens ?? 0), 0);

  return steps.length >= SUBAGENT_MAX_STEPS || usedTokens >= SUBAGENT_TOKEN_BUDGET;
};

/**
 * Turns any thrown value into a message suitable for an error-shaped result.
 *
 * @param error - Thrown value from the provider, SDK, or report shaping.
 * @returns The error message, or the stringified value when it is not an `Error`.
 */
function toErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * Resolves which read-only research capabilities the nested run actually has.
 *
 * It is the one place that reads `fetchUrl` and `webSearch` out of a tool set, so
 * the nested instruction in this module and the parent-facing tool description
 * in `tools/subagent.ts` cannot drift apart, and a subagent is never told to
 * search or fetch with a tool it does not have.
 *
 * @param tools - The read-only research tools the nested run may call.
 * @returns `both`, `search`, `fetch`, or `none`.
 */
export function resolveResearchCapability(tools: Record<string, Tool>): SubagentResearchCapability {
  const canFetch = "fetchUrl" in tools;
  const canSearch = "webSearch" in tools;

  if (canFetch && canSearch) {
    return "both";
  }

  if (canSearch) {
    return "search";
  }

  if (canFetch) {
    return "fetch";
  }

  return "none";
}

/**
 * Selects the research instruction matching the registered research tools.
 *
 * @param researchTools - The read-only research tools the nested run may call.
 * @returns The instruction for that set, or `undefined` when it has no web tools.
 */
function resolveResearchInstruction(researchTools: Record<string, Tool>): string | undefined {
  switch (resolveResearchCapability(researchTools)) {
    case "both":
      return SUBAGENT_RESEARCH_INSTRUCTION;
    case "search":
      return SUBAGENT_SEARCH_INSTRUCTION;
    case "fetch":
      return SUBAGENT_FETCH_INSTRUCTION;
    default:
      return undefined;
  }
}

/**
 * Bounds the report returned to the parent.
 *
 * A 150k-token report would overflow the parent context, so the report is
 * bounded by the character count the cap corresponds to: `estimateTextTokens` is
 * a chars/4 heuristic, so `SUBAGENT_RESULT_TOKEN_CAP` tokens is exactly
 * `SUBAGENT_RESULT_TOKEN_CAP * 4` characters.
 *
 * Any trailing note, including the truncation note and an optional budget note,
 * is part of that character budget, so the returned text is at most
 * `SUBAGENT_RESULT_TOKEN_CAP * 4` characters with or without the notes.
 *
 * @param report - Trimmed report text produced by the nested run.
 * @param trailingNote - Optional second note, folded into the same char budget.
 * @returns The bounded report and whether it was truncated.
 */
function boundReport(
  report: string,
  trailingNote?: string,
): { report: string; truncated: boolean } {
  const maxChars = SUBAGENT_RESULT_TOKEN_CAP * 4;
  const trailing = trailingNote ? `\n\n${trailingNote}` : "";

  if (report.length + trailing.length <= maxChars) {
    return { report: `${report}${trailing}`, truncated: false };
  }

  const suffix = `\n\n${SUBAGENT_TRUNCATION_NOTE}${trailing}`;
  const sliceLength = Math.max(0, maxChars - suffix.length);

  return {
    report: `${report.slice(0, sliceLength)}${suffix}`,
    truncated: true,
  };
}

/**
 * Runs one nested model call on the parent's provider and model and returns a
 * small, bounded report.
 *
 * The nested request never sees the parent conversation, summary, or
 * attachments: its system prompt is the parent system prompt plus
 * {@link SUBAGENT_SYSTEM_INSTRUCTION}, and its only input is the task string.
 * It can call exactly the read-only tools supplied by the caller (`researchTools`,
 * built once by `buildResearchTools` for this turn) and nothing else, so the
 * tool description and the nested run can never disagree.
 *
 * Budget enforcement happens per completed step through a custom `stopWhen`
 * that sums `step.usage.totalTokens` against {@link SUBAGENT_TOKEN_BUDGET}. That
 * bounds the loop but lets a single step overshoot by its own output, which the
 * model already caps. A hard `maxOutputTokens` was rejected because it would
 * also truncate reasoning.
 *
 * This thin wrapper records the run's timing and stats and delegates to
 * {@link executeSubagentRun}, so every path logs exactly one development line
 * from its `finally`: `completed`, `empty`, `timeout`, `cancelled`, `rejected`,
 * or `failed`. That includes an empty task, an oversized pre-flight estimate,
 * and an already-aborted parent signal, which never reach the provider. The task
 * text is never logged.
 *
 * It never throws: every failure path returns an error-shaped
 * {@link SubagentResult}, so nothing can break the parent stream.
 *
 * @param options - Task, source conversation, inherited runtime, parent abort signal, and research tools.
 * @returns A bounded report, or an error describing why no report was produced.
 */
export async function runSubagent(options: SubagentRunOptions): Promise<SubagentResult> {
  const startedAt = Date.now();
  const stats: SubagentRunStats = {
    outcome: "failed",
    stepCount: 0,
    usedTokens: 0,
    truncated: false,
    taskChars: 0,
  };

  try {
    return await executeSubagentRun(options, stats);
  } finally {
    if (import.meta.env.DEV) {
      // eslint-disable-next-line no-console
      console.log(
        `[personal-agent] subagent finished: steps=${stats.stepCount} tokens=${stats.usedTokens} duration=${Date.now() - startedAt} truncated=${stats.truncated} taskChars=${stats.taskChars} outcome=${stats.outcome}`,
      );
    }
  }
}

/**
 * Performs one nested subagent run and records its outcome in `stats`.
 *
 * Split out of {@link runSubagent} so the public entry point can guarantee one
 * development log line for every path, including the pre-flight rejections that
 * never reach the provider. Every return path sets `stats.outcome` before it
 * returns.
 *
 * @param options - Task, source conversation, inherited runtime, parent abort signal, and research tools.
 * @param stats - Mutable per-run stats the caller logs once the run settles.
 * @returns A bounded report, or an error describing why no report was produced.
 */
async function executeSubagentRun(
  options: SubagentRunOptions,
  stats: SubagentRunStats,
): Promise<SubagentResult> {
  const task = options.task.trim();
  stats.taskChars = task.length;

  if (!task) {
    stats.outcome = "rejected";

    return { error: "The subagent task must not be empty." };
  }

  const { runtime } = options;
  const totalInputText = `${runtime.systemPrompt}\n\n${task}`;

  if (estimateTextTokens(totalInputText) > SUBAGENT_TOKEN_BUDGET) {
    // Guard rail, effectively unreachable in normal use: the task is capped at
    // SUBAGENT_TASK_MAX_CHARS characters, so it takes a deliberately lowered
    // budget constant to observe this rejection.
    stats.outcome = "rejected";

    return { error: "The subagent task is too large for its token budget." };
  }

  const tools = options.researchTools;
  const hasTools = Object.keys(tools).length > 0;
  const researchInstruction = resolveResearchInstruction(tools);

  const system = [runtime.systemPrompt, SUBAGENT_SYSTEM_INSTRUCTION, researchInstruction]
    .filter(Boolean)
    .join("\n\n");

  // A local controller adds the timeout and mirrors the parent turn's abort.
  // `AbortSignal.any` is avoided because the ES2020 target and older WKWebView
  // builds do not provide it.
  const controller = new AbortController();
  let timedOut = false;
  let cancelled = false;

  const onParentAbort = () => {
    cancelled = true;
    controller.abort();
  };

  // An already-aborted signal never fires its listener, so it is handled
  // explicitly and reported as the cancellation it is.
  if (options.parentSignal?.aborted) {
    stats.outcome = "cancelled";

    return { error: "Subagent request cancelled." };
  }

  options.parentSignal?.addEventListener("abort", onParentAbort);

  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, SUBAGENT_TIMEOUT_MS);

  try {
    const model = createChatModel({
      providerName: runtime.providerName,
      baseUrl: runtime.baseUrl,
      apiKey: runtime.apiKey,
      connectionMode: runtime.connectionMode,
      conversationId: options.conversationId,
      modelId: runtime.modelId,
    });

    const { text, steps, totalUsage } = await generateText({
      model,
      system,
      prompt: task,
      reasoning: resolveReasoningEffort(runtime.thinkingLevel),
      maxRetries: 0,
      abortSignal: controller.signal,
      ...(hasTools ? { tools, stopWhen: SUBAGENT_STOP_CONDITION } : {}),
    });

    const report = text.trim();
    stats.stepCount = steps.length;
    stats.usedTokens = totalUsage.totalTokens ?? 0;

    if (!report) {
      stats.outcome = "empty";

      return { error: "The subagent returned an empty report." };
    }

    const reachedBudget = stats.usedTokens >= SUBAGENT_TOKEN_BUDGET;
    // The budget note is folded into the bounded report, so the returned text
    // stays inside the cap instead of growing past it by the note.
    const bounded = boundReport(report, reachedBudget ? SUBAGENT_BUDGET_NOTE : undefined);
    stats.truncated = bounded.truncated;

    stats.outcome = "completed";

    return bounded.truncated
      ? { report: bounded.report, truncated: true }
      : { report: bounded.report };
  } catch (error) {
    if (timedOut) {
      stats.outcome = "timeout";

      return {
        error: `The subagent timed out after ${Math.round(SUBAGENT_TIMEOUT_MS / 1000)} seconds.`,
      };
    }

    if (cancelled) {
      stats.outcome = "cancelled";

      return { error: "Subagent request cancelled." };
    }

    stats.outcome = "failed";

    return { error: `Subagent failed: ${toErrorMessage(error)}` };
  } finally {
    clearTimeout(timer);
    options.parentSignal?.removeEventListener("abort", onParentAbort);
  }
}
