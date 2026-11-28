import { getTursoConfig, tursoExecute, tursoSelect } from "#lib/turso";
import {
  isMemoryType,
  type MemoryRecord,
  type MemoryType,
  type StoredMemory,
} from "#lib/types/memory";
import type { TursoMemoryListRow, TursoMemoryRow } from "./memory-repository.types";

export const LONG_TERM_SCOPE_KEY = "global";

/**
 * Maximum number of stored memories the Settings list loads.
 *
 * The list has no pagination, so this is a hard cap rather than a page size:
 * the query returns the newest rows and the section says so when the cap is
 * reached. It keeps one mount of the settings section bounded regardless of how
 * many memories the database has accumulated.
 */
export const MEMORY_LIST_LIMIT = 200;

const SEARCH_ROW_LIMIT = 50;
const LIKE_ESCAPE_CHAR = "\\";
const MAX_SEARCH_TOKENS = 10;
const MIN_SEARCH_TOKEN_LENGTH = 3;

const SEARCH_STOPWORDS = new Set([
  "what",
  "where",
  "when",
  "who",
  "whom",
  "whose",
  "which",
  "why",
  "how",
  "does",
  "did",
  "are",
  "was",
  "were",
  "been",
  "have",
  "has",
  "had",
  "with",
  "from",
  "that",
  "this",
  "these",
  "those",
  "your",
  "you",
  "about",
  "there",
  "here",
  "then",
  "than",
  "also",
  "just",
  "like",
  "know",
  "tell",
  "please",
  "could",
  "would",
  "should",
  "them",
  "they",
  "their",
  "the",
  "and",
  "for",
  "recall",
  "remember",
]);

export function normalizeContent(content: string): string {
  return content.trim().toLowerCase();
}

export function scopeKeyFor(memoryType: MemoryType, conversationId: string | null): string {
  if (memoryType === "long_term") return LONG_TERM_SCOPE_KEY;
  return conversationId ?? "";
}

export function escapeLikeLiteral(value: string): string {
  return value.replace(/\\/g, "\\\\").replace(/%/g, "\\%").replace(/_/g, "\\_");
}

export function extractSearchTokens(normalizedQuery: string): string[] {
  const raw = normalizedQuery.toLowerCase().match(/[a-z0-9]+/g) ?? [];
  const seen = new Set<string>();
  const tokens: string[] = [];
  for (const token of raw) {
    if (token.length < MIN_SEARCH_TOKEN_LENGTH) continue;
    if (SEARCH_STOPWORDS.has(token)) continue;
    if (seen.has(token)) continue;
    seen.add(token);
    tokens.push(token);
    if (tokens.length >= MAX_SEARCH_TOKENS) break;
  }
  return tokens;
}

function createMemoryId(): string {
  return `mem-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

export function mapRowToMemory(row: TursoMemoryRow): MemoryRecord {
  return {
    id: row.id,
    memoryType: isMemoryType(row.memory_type) ? row.memory_type : "long_term",
    scopeKey: row.scope_key,
    content: row.content,
    conversationId: row.conversation_id,
    createdAt: new Date(row.created_at),
  };
}

export async function createMemory(params: {
  content: string;
  memoryType: MemoryType;
  conversationId?: string | null;
}): Promise<{ id: string; deduplicated: boolean }> {
  const config = getTursoConfig();
  if (!config) throw new Error("Turso not configured");

  const content = params.content.trim();
  const normalized = normalizeContent(content);
  const scopeKey = scopeKeyFor(params.memoryType, params.conversationId ?? null);
  const conversationId =
    params.memoryType === "short_term" ? (params.conversationId ?? null) : null;

  const existing = await tursoSelect<{ id: string }>(
    "SELECT id FROM memories WHERE memory_type = ? AND scope_key = ? AND normalized_content = ? LIMIT 1",
    [params.memoryType, scopeKey, normalized],
  );
  if (existing.length > 0 && existing[0]?.id) {
    return { id: existing[0].id, deduplicated: true };
  }

  const id = createMemoryId();
  const createdAt = new Date().toISOString();
  await tursoExecute(
    "INSERT OR IGNORE INTO memories (id, conversation_id, scope_key, memory_type, normalized_content, content, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
    [id, conversationId, scopeKey, params.memoryType, normalized, content, createdAt],
  );

  const canonical = await tursoSelect<{ id: string }>(
    "SELECT id FROM memories WHERE memory_type = ? AND scope_key = ? AND normalized_content = ? LIMIT 1",
    [params.memoryType, scopeKey, normalized],
  );
  const canonicalId = canonical[0]?.id ?? id;
  // INSERT OR IGNORE keeps rows safe under concurrency, but two racers that
  // both pass the pre-SELECT can reach here with the same canonical id. The
  // loser (whose INSERT was ignored) must report deduplicated:true.
  return { id: canonicalId, deduplicated: canonicalId !== id };
}

export async function searchMemories(params: {
  query: string;
  memoryTypes: MemoryType[];
  conversationId?: string | null;
}): Promise<MemoryRecord[]> {
  const config = getTursoConfig();
  if (!config) return [];
  if (params.memoryTypes.length === 0) return [];

  const normalizedQuery = normalizeContent(params.query);
  if (!normalizedQuery) return [];

  let tokens = extractSearchTokens(normalizedQuery);
  if (tokens.length === 0) {
    tokens = [normalizedQuery];
  }
  const tokenClauses = tokens
    .map(() => `normalized_content LIKE ? ESCAPE '${LIKE_ESCAPE_CHAR}'`)
    .join(" OR ");
  const typePlaceholders = params.memoryTypes.map(() => "?").join(", ");
  const args: unknown[] = [
    ...params.memoryTypes,
    ...tokens.map((token) => `%${escapeLikeLiteral(token)}%`),
  ];

  let scopeClause = "";
  if (params.conversationId) {
    scopeClause = ` AND ((memory_type = 'short_term' AND scope_key = ?) OR (memory_type = 'long_term' AND scope_key = ?))`;
    args.push(params.conversationId, LONG_TERM_SCOPE_KEY);
  } else {
    scopeClause = ` AND ((memory_type = 'long_term' AND scope_key = ?))`;
    args.push(LONG_TERM_SCOPE_KEY);
  }

  const rows = await tursoSelect<TursoMemoryRow>(
    `SELECT id, conversation_id, scope_key, memory_type, normalized_content, content, created_at
     FROM memories
     WHERE memory_type IN (${typePlaceholders}) AND (${tokenClauses})${scopeClause}
     ORDER BY created_at DESC LIMIT ${SEARCH_ROW_LIMIT}`,
    args,
  );

  return rows.map(mapRowToMemory);
}

/**
 * Maps one joined list row to the shape the Settings list renders.
 *
 * @param row - Row returned by {@link listMemories}, conversation title included.
 * @returns The memory with its short-term conversation title attached.
 */
function toStoredMemory(row: TursoMemoryListRow): StoredMemory {
  return {
    ...mapRowToMemory(row),
    conversationTitle: row.conversation_title,
  };
}

/**
 * Lists the newest stored memories for the Settings > Preferences section.
 *
 * The query is bounded by {@link MEMORY_LIST_LIMIT}, ordered by `created_at`
 * descending and then by `id` descending so rows stored in the same second keep
 * a stable order, and left joined to `conversations` so a short-term row carries
 * the title of the conversation it belongs to. Long-term rows have no
 * conversation and therefore no title.
 *
 * Following the repository convention for reads, a missing Turso configuration
 * is a no-op that returns `[]` instead of throwing, so a caller that must tell
 * "storage is not connected" apart from "nothing is stored" checks
 * `getTursoConfig()` first.
 *
 * @returns The newest stored memories, or `[]` when Turso is unconfigured.
 */
export async function listMemories(): Promise<StoredMemory[]> {
  const config = getTursoConfig();
  if (!config) return [];

  const rows = await tursoSelect<TursoMemoryListRow>(
    `SELECT m.id, m.conversation_id, m.scope_key, m.memory_type, m.normalized_content,
            m.content, m.created_at, c.title AS conversation_title
     FROM memories m
     LEFT JOIN conversations c ON c.id = m.conversation_id
     ORDER BY m.created_at DESC, m.id DESC
     LIMIT ${MEMORY_LIST_LIMIT}`,
  );

  return rows.map(toStoredMemory);
}

/**
 * Deletes exactly one stored memory by primary key and reports what it removed.
 *
 * The row is read before the delete so the caller can name the memory it
 * removed: both the forget tool and the Settings list report the deleted
 * content. A `null` result means "no Turso configuration" or "no row with that
 * id", so a caller that must tell those apart checks `getTursoConfig()` before
 * calling, which both in-app callers do.
 *
 * A row deleted between the select and the delete is still reported as
 * forgotten. That is accepted: it costs two round trips, the app is
 * single-user, and the user asked for the row to be gone either way.
 *
 * The delete is always keyed by primary key and never by content, type, or
 * pattern, so one call can only ever affect the single row the caller named.
 *
 * @param id - Primary key of the memory to remove.
 * @returns The removed row, or `null` when storage is unconfigured or no row matched.
 */
export async function deleteMemory(id: string): Promise<MemoryRecord | null> {
  const config = getTursoConfig();
  if (!config) return null;

  const rows = await tursoSelect<TursoMemoryRow>(
    `SELECT id, conversation_id, scope_key, memory_type, normalized_content, content, created_at
     FROM memories WHERE id = ? LIMIT 1`,
    [id],
  );
  const row = rows[0];
  if (!row) return null;

  await tursoExecute("DELETE FROM memories WHERE id = ?", [id]);

  return mapRowToMemory(row);
}

export async function clearMemories(memoryType?: MemoryType): Promise<void> {
  const config = getTursoConfig();
  if (!config) throw new Error("Turso not configured");
  if (memoryType) {
    await tursoExecute("DELETE FROM memories WHERE memory_type = ?", [memoryType]);
    return;
  }
  await tursoExecute("DELETE FROM memories", []);
}
