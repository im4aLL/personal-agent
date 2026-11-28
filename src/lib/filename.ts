/**
 * Pure filename helpers.
 *
 * These live here instead of in `download.ts` because that module imports the
 * Tauri dialog and core APIs. A module that only shapes a name - the Markdown
 * exporter, for example - can import `sanitizeFilename` without pulling Tauri
 * into its import graph.
 */

/**
 * Sanitize a string for use as a filename.
 * Strips path separators, control characters, and other unsafe chars.
 */
export function sanitizeFilename(name: string): string {
  return name
    .replace(/[/\\:*?"<>|]/g, "")
    // `\p{Cc}` is the Unicode control-character category: the ASCII control
    // range plus the C1 block (U+0080-U+009F). It therefore strips slightly more
    // than an ASCII-only range would, which is a safety improvement rather than
    // an exact swap.
    .replace(/\p{Cc}/gu, "")
    .slice(0, 255)
    .trim() || "untitled";
}
