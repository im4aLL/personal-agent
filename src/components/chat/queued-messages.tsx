"use client";

import { PaperclipIcon, XIcon } from "lucide-react";
import { Button } from "#components/ui/button";
import type { QueuedMessage } from "#store/chat-transient.types";

/**
 * Props of {@link QueuedMessages}: the waiting items of the visible
 * conversation plus the actions the composer exposes for them.
 */
interface QueuedMessagesProps {
  /** Waiting messages, oldest first, as stored in the transient slice. */
  messages: QueuedMessage[];
  /** Whether nothing is running, so the queue will not flush until resumed. */
  isPaused: boolean;
  /** Removes one item by id. */
  onRemove: (messageId: string) => void;
  /** Starts the queue again after a stop or a failed turn. */
  onResume: () => void;
  /** Drops every waiting item. */
  onClear: () => void;
}

/**
 * Builds a short, single-line preview of a queued message for its remove label.
 *
 * @param content - Raw queued content.
 * @returns The content truncated for use inside an accessible name.
 */
function previewOf(content: string): string {
  const singleLine = content.replace(/\s+/g, " ").trim();

  return singleLine.length > 40 ? `${singleLine.slice(0, 40)}...` : singleLine;
}

/**
 * Compact list of the messages waiting behind the running turn.
 *
 * It renders nothing when the queue is empty, so the composer is unchanged for
 * the common case. The header count is the only live region: announcing every
 * row would make each removal noisy. `Paused` is text rather than color-only,
 * and the rows are a real list with real buttons, so the queue is reachable by
 * keyboard without moving focus away from the composer.
 *
 * @param props - Queued items and their remove, resume, and clear actions.
 * @returns The queue panel, or `null` when nothing is waiting.
 */
export function QueuedMessages({
  messages,
  isPaused,
  onRemove,
  onResume,
  onClear,
}: QueuedMessagesProps) {
  if (messages.length === 0) {
    return null;
  }

  const count = messages.length;
  const countLabel = count === 1 ? "1 message" : `${count} messages`;

  return (
    <div className="mb-2">
      <div className="flex items-center gap-2 px-1 pb-1 text-xs">
        <span className="text-muted-foreground" aria-live="polite">
          <span className="font-medium">Queued</span>, {countLabel}
        </span>
        {isPaused && <span className="text-amber-500">Paused</span>}
        <div className="ml-auto flex items-center gap-1">
          {isPaused && (
            <Button type="button" variant="outline" size="xs" onClick={onResume}>
              Resume
            </Button>
          )}
          <Button
            type="button"
            variant="ghost"
            size="xs"
            aria-label="Clear all queued messages"
            onClick={onClear}
          >
            Clear all
          </Button>
        </div>
      </div>
      {/* biome-ignore lint/a11y/noRedundantRoles: the explicit `list` role plus real `<li>` children keep list semantics that Safari/VoiceOver drops once `list-style` is none */}
      <ul role="list" className="flex max-h-40 list-none flex-col gap-1 overflow-y-auto">
        {messages.map((message) => {
          const attachmentCount = message.attachments?.length ?? 0;

          return (
            <li
              key={message.id}
              className="flex items-center gap-2 rounded-md border bg-muted/40 px-2 py-1 text-xs"
            >
              <span className="min-w-0 flex-1 truncate">{message.content}</span>
              {attachmentCount > 0 && (
                <span className="flex shrink-0 items-center gap-1 text-muted-foreground">
                  <PaperclipIcon className="size-3" />
                  {attachmentCount === 1 ? "1 attachment" : `${attachmentCount} attachments`}
                </span>
              )}
              <Button
                type="button"
                variant="ghost"
                size="icon-xs"
                className="size-5 shrink-0 rounded-full"
                aria-label={`Remove queued message ${previewOf(message.content)}`}
                onClick={() => onRemove(message.id)}
              >
                <XIcon className="size-3" />
              </Button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
