import { sanitizeFilename } from "#lib/filename";
import type {
  Attachment,
  Conversation,
  Message,
  MessageRole,
  ThinkingBlock,
} from "#lib/types/chat";

/**
 * Longest title fragment kept in a default file name, counted in UTF-16 units,
 * never splitting a surrogate pair.
 *
 * The budget stays below the 255 UTF-16 units `sanitizeFilename` allows, so
 * appending `-YYYY-MM-DD` and the `.md` extension never reaches that later
 * slice, and the cap is applied one code point at a time, so a surrogate pair is
 * always kept or dropped whole.
 */
const MAX_FILENAME_BASE_LENGTH = 200;

/**
 * Separator between the header metadata and every message section: a blank
 * line, a `---` rule, and a blank line.
 */
const SECTION_SEPARATOR = "\n\n---\n\n";

/**
 * Builds the default file name for an exported conversation.
 *
 * The title is collapsed to one line, passed through `sanitizeFilename`, and cut
 * to at most `MAX_FILENAME_BASE_LENGTH` UTF-16 units without splitting a
 * surrogate pair, so path separators, control characters, and reserved
 * punctuation never reach the save dialog. The date stamp uses the local
 * calendar day of `date`, so the name matches the day the user saw in the app
 * instead of shifting with UTC.
 *
 * @param title - Conversation title; a blank title becomes `untitled`.
 * @param date - Timestamp to stamp; an invalid `Date` falls back to now.
 * @returns A base name **without** extension, because the save helper appends
 *   the extension of the Markdown MIME type.
 */
export function buildExportFilename(title: string, date: Date): string {
  const sanitized = sanitizeFilename(singleLine(title));
  const safeDate = Number.isNaN(date.getTime()) ? new Date() : date;
  let base = "";

  // One code point at a time, stopping before the accumulated length would pass
  // the budget: a surrogate pair counts as its two UTF-16 units, so the base is
  // never longer than the budget and never ends on half a pair.
  for (const character of sanitized) {
    if (base.length + character.length > MAX_FILENAME_BASE_LENGTH) {
      break;
    }

    base += character;
  }

  return `${base.trim()}-${formatLocalDate(safeDate)}`;
}

/**
 * Renders one conversation as a standalone Markdown document.
 *
 * The document is the whole conversation in stored order: a title heading, a
 * metadata list (created, updated, tags when present, message count), and one
 * section per message with its role heading and the blocks that describe it -
 * assistant provider/model/thinking metadata, a collapsed thinking section,
 * attachment names, the content verbatim, an edited stamp, and the error text.
 * Nothing here reads the store, the file system, or attachments' contents, so
 * the output is exactly the conversation the caller passed in.
 *
 * Reasoning and attachments are session-only: they are not persisted, so an
 * export taken after a reload omits them, matching what the UI can show.
 *
 * The document closes with a `---` rule followed by a single newline, and the
 * message content itself is never trimmed: only the separators are assembled by
 * this function.
 *
 * @param conversation - Conversation whose loaded messages should be exported.
 * @returns The complete Markdown document, ending with a closing rule and one
 *   trailing newline.
 */
export function formatConversationMarkdown(conversation: Conversation): string {
  const sections = [
    `# ${singleLine(conversation.title)}`,
    formatHeaderMetadata(conversation),
    ...conversation.messages.map(formatMessageSection),
  ];

  return `${sections.join(SECTION_SEPARATOR)}\n\n---\n`;
}

/**
 * Renders the metadata list that follows the title heading.
 *
 * @param conversation - Conversation whose header fields are formatted.
 * @returns Markdown list lines separated by newlines.
 */
function formatHeaderMetadata(conversation: Conversation): string {
  const lines = [
    `- **Created:** ${formatLocalStamp(conversation.createdAt)}`,
    `- **Updated:** ${formatLocalStamp(conversation.updatedAt)}`,
  ];
  const tags = conversation.tags.map(singleLine).filter((tag) => tag.length > 0);

  if (tags.length > 0) {
    lines.push(`- **Tags:** ${tags.join(", ")}`);
  }

  lines.push(`- **Messages:** ${conversation.messages.length}`);

  return lines.join("\n");
}

/**
 * Renders one message as a role heading plus its applicable blocks.
 *
 * The blocks follow a fixed document order - assistant metadata, thinking,
 * attachments, content, edited marker, error - and a block that does not apply
 * answers `null` (or is gated here), so a message without metadata is not padded
 * with empty lines. A message with no content still gets a placeholder, so two
 * section separators never end up adjacent with nothing between them.
 *
 * @param message - Message to render.
 * @returns The message section, without the surrounding separators.
 */
function formatMessageSection(message: Message): string {
  const errorBlock =
    message.status === "error" && message.error ? formatErrorBlock(message.error) : null;
  const blocks = [
    `## ${roleLabel(message.role)}`,
    formatAssistantMetadata(message),
    formatThinkingSection(message.reasoning),
    formatAttachments(message.attachments),
    message.content.trim().length > 0 ? message.content : "*(no content)*",
    formatEditedMarker(message.editedAt),
    errorBlock,
  ];

  return blocks.filter((block): block is string => block !== null).join("\n\n");
}

/**
 * Renders the assistant provider, model, and thinking line.
 *
 * The wording matches the message bubble - `Provider / Model` plus the same
 * `- Thinking: <level>` suffix - while the presentation differs by design: the
 * line is italic and the names are wrapped in backticks, so provider or model
 * labels containing underscores or asterisks render literally instead of turning
 * into emphasis.
 *
 * @param message - Message to describe.
 * @returns An italic metadata line, or `null` for a non-assistant message or
 *   one without model information.
 */
function formatAssistantMetadata(message: Message): string | null {
  if (message.role !== "assistant" || !message.model) {
    return null;
  }

  const thinkingSuffix =
    message.thinkingLevel && message.thinkingLevel !== "off"
      ? ` - Thinking: ${message.thinkingLevel}`
      : "";

  return `*\`${message.model.providerName}\` / \`${message.model.modelName}\`${thinkingSuffix}*`;
}

/**
 * Renders the reasoning as a collapsible Markdown block.
 *
 * The blank line after `</summary>` is required, otherwise the reasoning text is
 * treated as raw HTML content instead of Markdown.
 *
 * @param reasoning - Reasoning block of the message, when it has one.
 * @returns A `<details>` block, or `null` when there is no non-blank reasoning.
 */
function formatThinkingSection(reasoning: ThinkingBlock | undefined): string | null {
  if (!reasoning?.content.trim()) {
    return null;
  }

  return [
    "<details>",
    "<summary>Thinking</summary>",
    "",
    reasoning.content,
    "",
    "</details>",
  ].join("\n");
}

/**
 * Renders attachment names as one line.
 *
 * Only names are written: attachment bytes live in the message data and are
 * never embedded, so the note at the end of the line tells the reader the file
 * is text-only.
 *
 * @param attachments - Attachments of the message, when it had any.
 * @returns An italic attachment line, or `null` when there is nothing to list.
 */
function formatAttachments(attachments: Attachment[] | undefined): string | null {
  if (!attachments || attachments.length === 0) {
    return null;
  }

  const names = attachments
    .map((attachment) => singleLine(attachment.name))
    .filter((name) => name.length > 0);

  if (names.length === 0) {
    return null;
  }

  return `*Attachments:* ${names.join(", ")} (contents not included)`;
}

/**
 * Renders the edited marker of a message.
 *
 * @param editedAt - Edit timestamp, when the message was edited.
 * @returns An italic `Edited <stamp>` line, or `null` for an unedited message.
 */
function formatEditedMarker(editedAt: Date | undefined): string | null {
  return editedAt ? `*Edited ${formatLocalStamp(editedAt)}*` : null;
}

/**
 * Renders an error as a blockquote.
 *
 * Every line is prefixed, including blank ones, so a multi-line provider body
 * stays inside one blockquote instead of breaking out of it after its first
 * line.
 *
 * @param error - Provider error text.
 * @returns The blockquote, one `> ` prefixed line per input line.
 */
function formatErrorBlock(error: string): string {
  const [firstLine = "", ...rest] = error.split(/\r?\n/);
  const quotedLines = rest.map((line) => `> ${line}`.trimEnd());

  return [`> **Error:** ${firstLine.trim()}`, ...quotedLines].join("\n");
}

/**
 * Formats a date as the local calendar day.
 *
 * Local getters are used instead of `toLocaleDateString` (which yields slashes
 * on some locales) and `toISOString` (which can shift the day across timezones).
 *
 * @param date - Date to format.
 * @returns `YYYY-MM-DD` in local time.
 */
function formatLocalDate(date: Date): string {
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
}

/**
 * Formats a date as a local day and time.
 *
 * @param date - Date to format.
 * @returns `YYYY-MM-DD HH:mm` in local time.
 */
function formatLocalStamp(date: Date): string {
  return `${formatLocalDate(date)} ${pad2(date.getHours())}:${pad2(date.getMinutes())}`;
}

/**
 * Pads a number to two digits.
 *
 * @param value - Number to pad.
 * @returns The number as a two-digit string.
 */
function pad2(value: number): string {
  return String(value).padStart(2, "0");
}

/**
 * Collapses all whitespace runs into single spaces and trims the result.
 *
 * Used for every value that lands inside one Markdown line, so a pasted
 * multi-line title or file name cannot break a heading, a list item, or an
 * italic line into several blocks.
 *
 * @param value - Raw text.
 * @returns The text on one line, without leading or trailing whitespace.
 */
function singleLine(value: string): string {
  return value.replace(/\s+/g, " ").trim();
}

/**
 * Capitalizes a message role for use as a heading.
 *
 * @param role - Role of the message.
 * @returns `User`, `Assistant`, or `System`.
 */
function roleLabel(role: MessageRole): string {
  return role.charAt(0).toUpperCase() + role.slice(1);
}
