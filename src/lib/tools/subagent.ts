import { type Tool, tool } from "ai";
import { z } from "zod";
import {
  resolveResearchCapability,
  runSubagent,
  SUBAGENT_DEPTH,
  SUBAGENT_MAX_PER_TURN,
  SUBAGENT_TASK_MAX_CHARS,
} from "#lib/subagent";
import type { CreateSubagentToolOptions, SubagentResearchCapability } from "#lib/subagent.types";
import { logSubagentTurnFlagApproval, requestSubagentApproval } from "#lib/subagent-approval";

/** Description of the `task` argument shown to the model in the tool schema. */
const TASK_ARGUMENT_DESCRIPTION =
  "The complete, self-contained task for the subagent, including context, URLs, and what to report.";

/**
 * Schema of the `task` argument.
 *
 * A task is required and bounded, so a runaway model cannot send an unbounded
 * instruction into the nested run.
 */
const TASK_ARGUMENT_SCHEMA = z.string().min(1).max(SUBAGENT_TASK_MAX_CHARS);

/**
 * Describes the research tools the nested run actually has.
 *
 * The description must never promise web access the subagent does not have, so
 * it is derived from the exact tools the registry will hand to the nested run,
 * not from what is enabled globally.
 *
 * @param capability - Research capability resolved from those tools.
 * @returns One sentence describing the reachable tools.
 */
function describeResearchTools(capability: SubagentResearchCapability): string {
  if (capability === "both") {
    return "It can fetch web pages and run web search, then returns a concise report.";
  }

  if (capability === "fetch") {
    return "It can fetch web pages, then returns a concise report.";
  }

  if (capability === "search") {
    return "It can run web search, then returns a concise report.";
  }

  return (
    "It cannot reach the web in this configuration, so only give it tasks it can complete from " +
    "reasoning alone; it returns a concise report."
  );
}

/**
 * Builds the tool description shown to the parent model.
 *
 * It carries one concrete "use it for" and one "do not use it for" sentence so
 * the model delegates research-sized work instead of questions it can answer
 * directly, and it describes the research tools truthfully.
 *
 * @param researchTools - The read-only research tools registered for the nested run.
 * @returns The tool description for this configuration.
 */
function buildSubagentToolDescription(researchTools: Record<string, Tool>): string {
  const capability = resolveResearchCapability(researchTools);
  const canResearch = capability !== "none";
  const useCase = canResearch
    ? "Use it for multi-page research or an independent second opinion across sources, not for questions you can answer directly from this conversation or your own knowledge."
    : "Use it for drafting or an independent second opinion from reasoning alone, not for questions you can answer directly from this conversation or your own knowledge.";

  return (
    "Delegate one self-contained research or drafting task to a subagent running on the same model " +
    "as this conversation. The subagent does not see this conversation, cannot ask the user " +
    "anything, and cannot use side-effecting tools. " +
    describeResearchTools(capability) +
    " Put every instruction, link, and constraint it needs into the task string. " +
    useCase
  );
}

/**
 * Subagents currently running across the whole app.
 *
 * Module scope on purpose: the limit is global, so two conversations cannot
 * multiply cost. It is in-memory only and resets on reload, matching the
 * transient nature of the feature.
 */
let activeSubagentCount = 0;

/**
 * Reserves one of the app-wide in-flight subagent slots.
 *
 * Uses the single-threaded check-then-increment pattern, which is safe because
 * tool execution is event-loop ordered in the webview.
 *
 * @returns `true` when a slot was reserved, `false` when all slots are busy.
 */
export function tryAcquireSubagentSlot(): boolean {
  if (activeSubagentCount >= SUBAGENT_MAX_PER_TURN) {
    return false;
  }

  activeSubagentCount += 1;

  return true;
}

/**
 * Releases a slot reserved by {@link tryAcquireSubagentSlot}.
 *
 * Defensively clamped at zero so a double release can never make the limiter
 * believe more slots are free than exist.
 */
export function releaseSubagentSlot(): void {
  activeSubagentCount = Math.max(0, activeSubagentCount - 1);
}

/**
 * Turns any thrown value into a message suitable for an error-shaped result.
 *
 * @param error - Thrown value from approval, admission control, or the run.
 * @returns The error message, or the stringified value when it is not an `Error`.
 */
function toErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * Creates the `spawnSubagent` tool the parent model can call.
 *
 * Every call is gated, in this order: a runtime must exist, the nesting depth
 * guard, the per-turn budget, the approval gate, and the app-wide in-flight
 * slot. A denied or cancelled approval returns before a slot is acquired, so a
 * dialog left open never holds one of the five slots.
 *
 * The budget is the turn-scoped object supplied by the parent turn, so the cap
 * counts every attempt of one user turn; there is no per-instance fallback.
 *
 * The only way to skip the dialog is `allowSubagents === true`, which the
 * composer sets for exactly one turn. Nothing else can approve a run.
 *
 * The tool never throws into the parent stream: every failure path, including
 * an unexpected throw, returns an error-shaped result the parent can answer
 * around.
 *
 * @param options - Conversation identity, per-turn approval flag, depth, shared turn budget, research tools, and runtime getter.
 * @returns The `spawnSubagent` tool definition.
 */
export function createSubagentTool(options: CreateSubagentToolOptions) {
  const conversationId = options.conversationId ?? "";
  const conversationTitle = options.conversationTitle ?? "this conversation";
  const depth = options.depth ?? 0;

  return tool({
    description: buildSubagentToolDescription(options.researchTools),
    inputSchema: z.object({ task: TASK_ARGUMENT_SCHEMA.describe(TASK_ARGUMENT_DESCRIPTION) }),
    execute: async ({ task }, { abortSignal }) => {
      try {
        const runtime = options.resolveRuntime();

        if (!runtime) {
          return { error: "No provider is available for the subagent." };
        }

        if (depth >= SUBAGENT_DEPTH) {
          return { error: "Nested subagents are not allowed." };
        }

        // Turn-scoped quota: `options.subagentBudget` is shared by every tool
        // instance of the turn and is never decremented, because it is a
        // cumulative budget rather than a concurrency measure.
        if (options.subagentBudget.spawned >= SUBAGENT_MAX_PER_TURN) {
          return {
            error: `Subagent limit reached: this turn already used its ${SUBAGENT_MAX_PER_TURN} subagents. Answer with what you have instead of spawning another one.`,
          };
        }

        // Consent scope: `allowSubagents` is captured once per user turn and
        // re-passed on every attempt of that turn, so the AI SDK's automatic
        // in-turn retries keep that turn's consent. The user-facing retry,
        // regenerate, and edit paths start a new turn with consent off, so they
        // prompt again.
        if (options.allowSubagents === true) {
          // The user turned on the one-shot toggle before sending. Everything
          // else about this call still applies.
          logSubagentTurnFlagApproval({ conversationId, taskChars: task.length });
        } else {
          const decision = await requestSubagentApproval({
            conversationId,
            conversationTitle,
            task,
            providerName: runtime.providerName,
            modelName: runtime.modelId,
            signal: abortSignal,
          });

          if (decision === "denied") {
            return { error: "Subagent request denied by the user." };
          }

          if (decision !== "approved") {
            return { error: "Subagent request cancelled." };
          }
        }

        if (!tryAcquireSubagentSlot()) {
          return {
            error: `All ${SUBAGENT_MAX_PER_TURN} subagent slots are busy. Wait for a running subagent to finish and try again.`,
          };
        }

        // Counted only after a slot is acquired, so an early return above never
        // consumes quota.
        options.subagentBudget.spawned += 1;

        try {
          return await runSubagent({
            task,
            conversationId,
            runtime,
            parentSignal: abortSignal,
            researchTools: options.researchTools,
          });
        } finally {
          releaseSubagentSlot();
        }
      } catch (error) {
        return { error: `Subagent failed: ${toErrorMessage(error)}` };
      }
    },
  });
}
