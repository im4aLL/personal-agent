"use client";

import { Trash2Icon } from "lucide-react";
import { Badge } from "#components/ui/badge";
import { Button } from "#components/ui/button";
import type { MemoryType, StoredMemory } from "#lib/types/memory";

/** Props of {@link MemoryListRow}: one stored memory and its forget action. */
interface MemoryListRowProps {
  /** The stored memory to render. */
  memory: StoredMemory;
  /** Whether a mutation is running, which disables this row's forget button. */
  disabled: boolean;
  /** Called with this row's memory when its trash button is pressed. */
  onForget: (memory: StoredMemory) => void;
}

/**
 * Display label of a memory type.
 *
 * It is shared with the delete confirmation so the badge and the dialog can
 * never name the same type differently.
 *
 * @param memoryType - Stored type of the memory.
 * @returns `Short-term` or `Long-term`.
 */
export function memoryTypeLabel(memoryType: MemoryType): string {
  return memoryType === "short_term" ? "Short-term" : "Long-term";
}

/**
 * Collapses a memory's content into one line for a preview.
 *
 * The same helper feeds the row's accessible name, the delete dialog, and the
 * toast, so a memory containing newlines or repeated whitespace cannot break a
 * single-line surface. It never changes what is stored or what the list renders
 * as the memory itself.
 *
 * @param content - Raw stored content, which may span several lines.
 * @param maxLength - Maximum characters kept before the ellipsis.
 * @returns Single-line preview, with `...` appended when it was cut.
 */
export function previewText(content: string, maxLength: number): string {
  const collapsed = content.replace(/\s+/g, " ").trim();

  if (collapsed.length <= maxLength) {
    return collapsed;
  }

  return `${collapsed.slice(0, maxLength)}...`;
}

/**
 * Formats the stored date of a memory for the settings list.
 *
 * @param date - Creation time of the memory row.
 * @returns The date and time in the user's local format.
 */
function formatStoredAt(date: Date): string {
  return date.toLocaleString();
}

/**
 * One stored memory row of the Settings > Preferences list.
 *
 * It renders the type as text, the stored date, the full content, and - for
 * short-term rows only - the conversation the memory belongs to, showing
 * `deleted` when that conversation row is gone. The trash button only opens the
 * confirmation in its parent; it never deletes on its own, so this component
 * holds no state and performs no storage call.
 *
 * @param props - The memory, whether mutations are disabled, and the forget callback.
 * @returns A list item for one stored memory.
 */
export function MemoryListRow({ memory, disabled, onForget }: MemoryListRowProps) {
  return (
    <li className="flex items-start gap-3 p-3">
      <div className="min-w-0 flex-1 space-y-1">
        <div className="flex flex-wrap items-center gap-2">
          <Badge variant="secondary">{memoryTypeLabel(memory.memoryType)}</Badge>
          <span className="text-xs text-muted-foreground">{formatStoredAt(memory.createdAt)}</span>
        </div>
        <p className="text-sm break-words whitespace-pre-wrap">{memory.content}</p>
        {memory.memoryType === "short_term" && (
          <p className="text-xs text-muted-foreground">
            Conversation: {memory.conversationTitle ?? "deleted"}
          </p>
        )}
      </div>
      <Button
        type="button"
        variant="ghost"
        size="icon-xs"
        aria-label={`Forget memory: ${previewText(memory.content, 60)}`}
        disabled={disabled}
        onClick={() => onForget(memory)}
      >
        <Trash2Icon />
      </Button>
    </li>
  );
}
