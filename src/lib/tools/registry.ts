import type { Tool } from "ai";
import {
  loadCreateImageApiKey,
  loadCreateImageBaseUrl,
  loadCreateImageDefaultSize,
  loadCreateImageEnabled,
  loadCreateImageModel,
  loadCreatePdfEnabled,
  loadCreateSvgEnabled,
  loadDuckDuckGoSearchEnabled,
  loadGoogleSearchEnabled,
  loadMemoryEnabled,
} from "#lib/config";
import { isCommandCode } from "#lib/providers";
import { SUBAGENT_DEPTH } from "#lib/subagent";
import { getTursoConfig } from "#lib/turso";
import { createImageTool } from "./create-image";
import { createPdfTool } from "./create-pdf";
import { createSvgTool } from "./create-svg";
import { createDuckDuckGoSearchTool } from "./duckduckgo-search";
import { createForgetTool } from "./forget";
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
 * configured Turso database). The `forget` tool is registered inside that same
 * memory gate and receives the `Allow agent to forget memories` setting read
 * when the turn started, so a turn with the switch off still has the tool and
 * still refuses to delete.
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
 * @param options - Conversation identity, the Settings approval and forgetting flags, depth, shared turn budget, and runtime getter.
 * @returns Enabled tools keyed by tool name.
 */
export function buildEnabledTools(options: BuildEnabledToolsOptions): Record<string, Tool> {
  const {
    conversationId,
    conversationTitle,
    allowSubagents,
    allowForgetting,
    depth = 0,
    subagentBudget,
  } = options;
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

  if (loadCreateSvgEnabled() && options.onImageGenerated) {
    tools.createSvg = createSvgTool({
      onImageGenerated: options.onImageGenerated,
    });
  }

  if (loadCreateImageEnabled() && options.onImageGenerated) {
    const imageBaseUrl = loadCreateImageBaseUrl()?.trim() ?? "";
    const imageApiKey = loadCreateImageApiKey()?.trim() ?? "";
    const imageModel = loadCreateImageModel()?.trim() ?? "";

    if (imageBaseUrl && imageApiKey && imageModel && !isCommandCode(imageBaseUrl)) {
      tools.createImage = createImageTool({
        baseUrl: imageBaseUrl,
        apiKey: imageApiKey,
        model: imageModel,
        defaultSize: loadCreateImageDefaultSize(),
        onImageGenerated: options.onImageGenerated,
      });
    }
  }

  // Memory tools are registered only when the master switch is on and Turso
  // storage is configured. No memory query or write happens otherwise. The
  // Settings switch for deletion never changes which tools exist, only whether
  // `forget` may delete.
  if (loadMemoryEnabled() && getTursoConfig()) {
    tools.remember = createRememberTool({ conversationId });
    tools.recall = createRecallTool({ conversationId });
    tools.forget = createForgetTool({ allowForgetting });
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
