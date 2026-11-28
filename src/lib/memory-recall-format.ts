import { estimateTextTokens } from "#lib/context";
import type { MemoryRecord, MemoryType, RecallResult } from "#lib/types/memory";

/**
 * Short label of a memory type, exactly as the recall result spells it.
 *
 * @param memoryType - Stored type of the memory.
 * @returns `short-term` or `long-term`.
 */
function typeLabel(memoryType: MemoryType): string {
  return memoryType === "short_term" ? "short-term" : "long-term";
}

/**
 * Estimate-only text of one recall row.
 *
 * It exists solely so `estimateTextTokens` can measure the per-row overhead
 * (type label, memory id, and separator) against the configured cap. The model
 * receives the structured `{ id, type, content }` objects instead, and the UI
 * never renders this string, so it must not be treated as display or model
 * text. Because the id is part of the counted text, the same cap now fits
 * slightly fewer rows than before, while the JSON payload carries the id in its
 * own field.
 *
 * @param id - Memory id the model can later pass back to the forget tool.
 * @param memoryType - Stored type of the memory.
 * @param content - Full memory content.
 * @returns The bracketed label plus the content.
 */
function itemText(id: string, memoryType: MemoryType, content: string): string {
  return `[${typeLabel(memoryType)} ${id}] ${content}`;
}

/**
 * Builds the bounded recall result the model receives.
 *
 * Rows are added in the order the search returned them (newest first) while the
 * running estimate - label, id, content, and the `\n\n` separator before every
 * row after the first - stays within `tokenCap`. The first row that does not
 * fit ends the result: it is cut to the remaining window when that window is
 * larger than its own label plus a minimum content window, and the result is
 * flagged `truncated` either way, so a cut or omitted row is never silently
 * dropped. When not even one row fits, the result is empty, `truncated`, and
 * carries a message instead of a partial memory.
 *
 * @param memories - Matching memories, newest first, as the repository returned them.
 * @param tokenCap - Maximum estimated tokens of the formatted rows.
 * @returns The rows that fit, the truncation flag, the counted estimate, and an
 *   explanatory message for an empty result.
 */
export function formatRecallResult(memories: MemoryRecord[], tokenCap: number): RecallResult {
  if (memories.length === 0) {
    return {
      memories: [],
      truncated: false,
      estimatedTokens: 0,
      message: "No matching memories found.",
    };
  }

  const separator = "\n\n";
  const separatorTokens = estimateTextTokens(separator);
  const result: RecallResult["memories"] = [];
  let usedTokens = 0;
  let truncated = false;

  for (const memory of memories) {
    const fullText = itemText(memory.id, memory.memoryType, memory.content);
    const fullTokens = estimateTextTokens(fullText);
    const prefixTokens = result.length > 0 ? separatorTokens : 0;

    if (usedTokens + prefixTokens + fullTokens <= tokenCap) {
      result.push({ id: memory.id, type: memory.memoryType, content: memory.content });
      usedTokens += prefixTokens + fullTokens;
      continue;
    }

    truncated = true;
    const remaining = tokenCap - usedTokens - prefixTokens;
    const labelTokens = estimateTextTokens(`[${typeLabel(memory.memoryType)} ${memory.id}] `);
    const minContentTokens = 4;

    if (remaining > labelTokens + minContentTokens) {
      const allowedContentChars = Math.max(0, (remaining - labelTokens) * 4 - 16);
      const truncatedContent = `${memory.content.slice(0, allowedContentChars).trimEnd()}... [truncated]`;
      result.push({ id: memory.id, type: memory.memoryType, content: truncatedContent });
      usedTokens = tokenCap;
    }

    break;
  }

  if (result.length === 0) {
    return {
      memories: [],
      truncated: true,
      estimatedTokens: 0,
      message: "Matching memories exceed the recall token cap and were omitted.",
    };
  }

  return { memories: result, truncated, estimatedTokens: usedTokens };
}
