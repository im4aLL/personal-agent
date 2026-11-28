export const MEMORY_TYPES = ["short_term", "long_term"] as const;

export type MemoryType = (typeof MEMORY_TYPES)[number];

export function isMemoryType(value: unknown): value is MemoryType {
  return value === "short_term" || value === "long_term";
}

/**
 * One stored memory row, as the repository maps it out of Turso.
 *
 * `scopeKey` is the deduplication scope (`global` for long-term rows and the
 * conversation id for short-term rows), and `conversationId` is `null` for
 * long-term rows by construction.
 */
export interface MemoryRecord {
  id: string;
  memoryType: MemoryType;
  scopeKey: string;
  content: string;
  conversationId: string | null;
  createdAt: Date;
}

/**
 * A stored memory as shown in the Settings > Preferences list.
 *
 * It adds the conversation title that the list query resolves for short-term
 * rows through a left join, so the section can say where a conversation-scoped
 * fact came from without a second query per row.
 */
export interface StoredMemory extends MemoryRecord {
  /**
   * Title of the conversation a short-term memory belongs to.
   *
   * It is `null` for long-term rows, which belong to no conversation, and for a
   * short-term row whose conversation row is gone (deleted outside the app, or
   * removed before its memories were cleaned up), which the list renders as
   * `deleted`.
   */
  conversationTitle: string | null;
}

/**
 * One memory emitted inside a recall tool result.
 *
 * `id` is the stable handle accepted by `deleteMemory` and by the forget tool,
 * so the model can name exactly one row later. It must be passed back verbatim:
 * it is an opaque identifier, not a display value, and no layer should parse,
 * reformat, or show it.
 */
export interface RecalledMemory {
  id: string;
  type: MemoryType;
  content: string;
}

/**
 * Bounded result the `recall` tool returns to the model.
 *
 * `estimatedTokens` counts the formatted rows the result was built from (type
 * label, memory id, and content), so it describes the cap accounting rather
 * than the JSON payload size. `truncated` is set when a matching row was cut or
 * omitted to stay inside the cap, and `message` explains an empty result.
 */
export interface RecallResult {
  memories: RecalledMemory[];
  truncated: boolean;
  estimatedTokens: number;
  message?: string;
}
