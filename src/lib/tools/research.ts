import type { Tool } from "ai";
import { loadFetchEnabled, loadTavilyApiKey, loadWebSearchEnabled } from "#lib/config";
import { createFetchUrlTool } from "./fetch-url";
import { createWebSearchTool } from "./web-search";

/**
 * Builds the read-only research tool set a subagent is allowed to call.
 *
 * This is a security boundary, not a convenience list. Only tools that read
 * public web content and never touch the user's machine, files, database, or
 * another model are admitted:
 *
 * - `fetchUrl` when URL fetching is enabled in Settings > Tool.
 * - `webSearch` when web search is enabled and a Tavily API key is saved.
 *
 * Everything else must stay out and any addition needs its own review:
 *
 * - `spawnSubagent` would break the one-level nesting limit.
 * - `googleSearch` / `duckduckgoSearch` open a visible webview and wait for a
 *   human click, which a background nested run can never satisfy.
 * - `createPdf` writes a file through a save dialog.
 * - `remember` writes to Turso, `recall` would surface the user's stored
 *   personal memory into a report the parent never asked to retrieve, and
 *   `forget` would let a background run delete a row the parent never named.
 *
 * The gating mirrors the parent tool set, so a subagent can never use a tool the
 * user disabled.
 *
 * @returns Enabled research tools keyed by tool name; empty when both toggles are off.
 */
export function buildResearchTools(): Record<string, Tool> {
  const tools: Record<string, Tool> = {};

  if (loadFetchEnabled()) {
    tools.fetchUrl = createFetchUrlTool();
  }

  if (loadWebSearchEnabled()) {
    const apiKey = loadTavilyApiKey();

    if (apiKey) {
      tools.webSearch = createWebSearchTool(apiKey);
    }
  }

  return tools;
}
