import { createConversationId, createMessageId } from "#lib/ids";
import type { Conversation, Message } from "#lib/types/chat";

/**
 * Every fork title starts with this marker. It doubles as the only origin
 * marker the app stores: there is no lineage column, so the title is what tells
 * the user (and `forkTitle` itself) where a conversation came from.
 */
const FORK_TITLE_PREFIX = "Forked from ";

/**
 * Trailing marker produced by a message fork, e.g. ` (through message 4)`.
 * Stripped before a new title is built so forks of forks do not stack markers.
 */
const THROUGH_MESSAGE_SUFFIX = / \(through message \d+\)$/;

/**
 * Builds the title of a forked conversation.
 *
 * A fork marker is a prefix (`Forked from <source title>`) rather than a
 * suffix, because the source title is repeated verbatim and a suffix makes long
 * sidebar titles unreadable. Any existing fork marker is stripped from the
 * source title first, so a fork of a fork cannot stack prefixes or suffixes.
 *
 * @param sourceTitle - Title of the conversation being copied.
 * @param throughIndex - Zero-based index of the last copied message, or
 *   `null`/`undefined` for a whole-conversation fork. The rendered marker is
 *   1-based, so index `3` becomes `(through message 4)`.
 * @returns The new title, never empty unless the source title itself is empty.
 */
export function forkTitle(sourceTitle: string, throughIndex?: number | null): string {
  const withoutPrefix = sourceTitle.startsWith(FORK_TITLE_PREFIX)
    ? sourceTitle.slice(FORK_TITLE_PREFIX.length)
    : sourceTitle;
  const base = withoutPrefix.replace(THROUGH_MESSAGE_SUFFIX, "");

  if (typeof throughIndex !== "number") {
    return `${FORK_TITLE_PREFIX}${base}`;
  }

  return `${FORK_TITLE_PREFIX}${base} (through message ${throughIndex + 1})`;
}

/**
 * Copies one source message into a fork with a new id and timestamp.
 *
 * `status` and `error` describe a turn in flight (or a failed one), not
 * history, so they are dropped by omission: the fork never starts with a
 * spinner or an error banner. Every other field - including `reasoning` and
 * `attachments`, which are session-only and shared by reference on purpose -
 * is copied as-is.
 *
 * @param message - Source message to copy.
 * @param createdAt - Timestamp to assign to the copy.
 * @returns A new message object that shares no mutable state with the source.
 */
function copyForkedMessage(message: Message, createdAt: Date): Message {
  const { status, error, ...carried } = message;

  return {
    ...carried,
    id: createMessageId(),
    createdAt,
  };
}

/**
 * Reports whether the last message of a message list is an assistant message
 * that carries only an error.
 *
 * Such a message would become an empty assistant turn once the copy drops
 * `status` and `error`, so it is not copied.
 *
 * @param messages - Messages to inspect. An empty list never ends with one.
 * @returns `true` when the last message is an error-only assistant message.
 */
function endsWithErrorOnlyAssistant(messages: Message[]): boolean {
  const last = messages[messages.length - 1];

  return (
    last !== undefined &&
    last.role === "assistant" &&
    last.status === "error" &&
    last.content.trim().length === 0
  );
}

/**
 * Reports whether a list of messages can be forked at all.
 *
 * A list is copyable exactly when at least one message survives the trailing
 * error-only drop, so an empty conversation and an error-only conversation both
 * answer `false`. This is the single copyability rule: the builder below uses
 * it for its `null` result, and the fork guard uses it to keep the header
 * button and the per-message action disabled. For a loaded source, a control is
 * therefore never enabled for a fork that can only fail; an unloaded error-only
 * source stays clickable until its load completes, so that click ends in the
 * "nothing to fork" toast instead.
 *
 * @param messages - Messages that a fork would copy.
 * @returns `true` when at least one message would be copied.
 */
export function hasForkableMessages(messages: Message[]): boolean {
  return messages.length - (endsWithErrorOnlyAssistant(messages) ? 1 : 0) > 0;
}

/**
 * Builds a forked copy of a conversation, or `null` when there is nothing to
 * copy.
 *
 * The fork is a plain conversation: new conversation and message ids,
 * strictly increasing 1 ms timestamps starting at the current time, copied
 * tags, no pin, and no transient turn state. The source conversation is never
 * mutated, and this module owns no persistence - the store action persists the
 * result.
 *
 * Compaction summary carry-over: the summary still describes the copied
 * messages `[0..cutoffIndex]` byte for byte, so it is carried only when the
 * copy covers its cutoff, with `summarizedUpToId` remapped to the fork's own
 * message id. A cut that stops before the cutoff drops the summary instead of
 * lying about content the fork does not contain.
 *
 * A failed turn is not history: because the copy drops `status` and `error`, a
 * trailing assistant message that carries only an error (an error status with
 * empty trimmed content) would become an empty assistant turn in the fork. Such
 * a tail is dropped, and the fork returns `null` when nothing is left to copy,
 * so neither the store nor either UI entry point can create an error-only fork.
 * Dropping only the tail is deliberate: an empty error assistant message earlier
 * in the history is copied like any other message, because the source
 * conversation carries the identical shape and filtering that class of problem
 * belongs to the outgoing-context filter, not to the copy. The drop rule is
 * exposed as {@link hasForkableMessages}, which is what keeps the fork controls
 * disabled for a conversation this builder would refuse.
 *
 * @param source - Conversation to copy. Its messages must already be loaded.
 * @param upToMessageId - Id of the last message to copy, or `null`/`undefined`
 *   to copy the whole conversation.
 * @returns The new conversation, or `null` when the source has no messages or
 *   `upToMessageId` is not part of the source.
 */
export function buildForkedConversation(
  source: Conversation,
  upToMessageId?: string | null,
): Conversation | null {
  if (source.messages.length === 0) {
    return null;
  }

  const cutIndex =
    upToMessageId == null
      ? source.messages.length - 1
      : source.messages.findIndex((message) => message.id === upToMessageId);

  if (cutIndex === -1) {
    return null;
  }

  // `slice` already returns a new array, so removing the error-only tail here
  // cannot touch the source.
  const copiedMessages = source.messages.slice(0, cutIndex + 1);

  // The copyability rule the fork guard shares, so a control that is enabled
  // and a fork that succeeds always agree.
  if (!hasForkableMessages(copiedMessages)) {
    return null;
  }

  if (endsWithErrorOnlyAssistant(copiedMessages)) {
    copiedMessages.pop();
  }

  const now = Date.now();
  const forkedMessages = copiedMessages.map((message, index) =>
    copyForkedMessage(message, new Date(now + index)),
  );

  // Computed on the source slice, before ids are assigned, so the cutoff is
  // matched against real source ids and only then remapped.
  const cutoffIndex = source.summarizedUpToId
    ? copiedMessages.findIndex((message) => message.id === source.summarizedUpToId)
    : -1;
  const hasCopiedSummary =
    typeof source.summary === "string" && source.summary.trim().length > 0 && cutoffIndex !== -1;

  return {
    id: createConversationId(),
    title: forkTitle(source.title, upToMessageId == null ? null : copiedMessages.length - 1),
    messages: forkedMessages,
    pinned: false,
    // Copied, not shared: later tag edits in the fork must not touch the source.
    tags: [...source.tags],
    summary: hasCopiedSummary ? source.summary : null,
    summarizedUpToId: hasCopiedSummary ? forkedMessages[cutoffIndex].id : null,
    createdAt: new Date(now),
    updatedAt: new Date(now),
  };
}
