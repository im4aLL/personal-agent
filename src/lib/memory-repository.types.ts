/**
 * Wire shape of one `memories` row as the Turso HTTP client returns it.
 *
 * Column names stay snake_case because the client emits SQL column names, and
 * `memory_type` stays a plain `string` until `isMemoryType` narrows it. The row
 * is an untrusted wire value: nothing downstream may assume a column is present
 * or already typed.
 */
export interface TursoMemoryRow {
  id: string;
  conversation_id: string | null;
  scope_key: string;
  memory_type: string;
  normalized_content: string;
  content: string;
  created_at: string;
}

/**
 * Wire shape of one `memories` row joined to the conversation it belongs to.
 *
 * It extends {@link TursoMemoryRow} with `conversation_title`, which is `null`
 * whenever the left join matched no conversation row: long-term memories have
 * no conversation, and a short-term memory can outlive a conversation row that
 * was removed out of band.
 */
export interface TursoMemoryListRow extends TursoMemoryRow {
  conversation_title: string | null;
}
