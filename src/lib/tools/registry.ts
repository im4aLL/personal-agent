import type { Tool } from "ai";
import {
  loadCreatePdfEnabled,
  loadDuckDuckGoSearchEnabled,
  loadGoogleSearchEnabled,
  loadMemoryEnabled,
} from "#lib/config";
import { SUBAGENT_DEPTH } from "#lib/subagent";
import { getTursoConfig } from "#lib/turso";
import { createPdfTool } from "./create-pdf";
import { createDuckDuckGoSearchTool } from "./duckduckgo-search";
import { createGoogleSearchTool } from "./google-search";
import { createRecallTool } from "./recall";
import type { BuildEnabledToolsOptions } from "./registry.types";
import { createRememberTool } from "./remember";
import { buildResearchTools } from "./research";
import { createSubagentTool } from "./subagent";

/**
 * Assembles the parent tool set for one assistant attempt.
 *
 * The read-only research subset comes from `buildResearchTools` so the parent
 * and every subagent share one definition of `fetchUrl` and `webSearch`. On top
 * of that, this adds the interactive and side-effecting tools the parent alone
 * may use, exactly as before: `googleSearch`, `duckduckgoSearch`, `createPdf`,
 * and the memory tools (which additionally need the master memory switch and a
 * configured Turso database).
 *
 * `spawnSubagent` is registered only while `depth` is below
 * {@link SUBAGENT_DEPTH}, so a future nested tool set cannot expose it even if
 * the research builder changes. It is registered for every non-Gemini provider
 * regardless of the research toggles; only the research tools it inherits follow
 * them, which is why the same built set is passed into it as its single source
 * of truth.
 *
 * Gemini providers never reach this function: the caller supplies an empty tool
 * set for them because of the upstream tool-call issue.
 *
 * @param options - Conversation identity, per-turn subagent approval flag, depth, shared turn budget, and runtime getter.
 * @returns Enabled tools keyed by tool name.
 */
export function buildEnabledTools(options: BuildEnabledToolsOptions): Record<string, Tool> {
  const { conversationId, conversationTitle, allowSubagents, depth = 0, subagentBudget } = options;
  // Built once and passed by reference into the subagent tool, so the parent tool
  // set, the tool description, and the nested research tools can never diverge.
  const researchTools = buildResearchTools();
  const tools: Record<string, Tool> = { ...researchTools };

  if (loadGoogleSearchEnabled()) {
    tools.googleSearch = createGoogleSearchTool();
  }

  if (loadDuckDuckGoSearchEnabled()) {
    tools.duckduckgoSearch = createDuckDuckGoSearchTool();
  }

  if (loadCreatePdfEnabled()) {
    tools.createPdf = createPdfTool();
  }

  // Memory tools are registered only when the master switch is on and Turso
  // storage is configured. No memory query or write happens otherwise.
  if (loadMemoryEnabled() && getTursoConfig()) {
    tools.remember = createRememberTool({ conversationId });
    tools.recall = createRecallTool({ conversationId });
  }

  if (depth < SUBAGENT_DEPTH) {
    tools.spawnSubagent = createSubagentTool({
      conversationId,
      conversationTitle,
      allowSubagents,
      depth,
      subagentBudget,
      researchTools,
      resolveRuntime: options.resolveSubagentRuntime,
    });
  }

  return tools;
}
