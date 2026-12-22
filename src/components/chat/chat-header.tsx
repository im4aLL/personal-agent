"use client";

import { DownloadIcon, GitForkIcon, MoreHorizontalIcon, PinIcon, PinOffIcon } from "lucide-react";
import { useRef, useState } from "react";
import { Button } from "#components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "#components/ui/dropdown-menu";
import { Input } from "#components/ui/input";
import { SidebarTrigger, useSidebar } from "#components/ui/sidebar";
import { Tooltip, TooltipContent, TooltipTrigger } from "#components/ui/tooltip";
import { hasMacOSOverlayTitlebar } from "#lib/platform";
import { cn } from "#lib/utils";
import type { ChatHeaderProps } from "./chat-header.types";
import { SessionUsageMeter } from "./session-usage-meter";
import { TagEditor } from "./tag-editor";

/**
 * Renders the active chat header with inline title editing and responsive action controls.
 *
 * @param props - Conversation metadata, action callbacks, and usage meter identifiers.
 */
export function ChatHeader({
  title,
  pinned,
  tags,
  existingTags,
  onTagsChange,
  onTogglePin,
  onRename,
  onFork,
  forkDisabled = false,
  onExport,
  exportDisabled = false,
  conversationId,
  lastTurnMessageId,
}: ChatHeaderProps) {
  const { isMobile, state: sidebarState } = useSidebar();
  const overlayTitlebar = hasMacOSOverlayTitlebar();
  const needsTrafficLightInset = overlayTitlebar && (isMobile || sidebarState === "collapsed");
  const [isEditing, setIsEditing] = useState(false);
  const [draft, setDraft] = useState(title);
  const inputRef = useRef<HTMLInputElement>(null);
  const isCancellingRef = useRef(false);

  /** Enters inline title edit mode and selects the current title text. */
  function startEditing(): void {
    isCancellingRef.current = false;
    setDraft(title);
    setIsEditing(true);
    requestAnimationFrame(() => {
      inputRef.current?.focus();
      inputRef.current?.select();
    });
  }

  /** Saves the edited title when non-empty and changed, then exits edit mode. */
  function commitEditing(): void {
    if (isCancellingRef.current) {
      isCancellingRef.current = false;
      setIsEditing(false);
      return;
    }

    const trimmed = draft.trim();

    if (trimmed && trimmed !== title) {
      onRename(trimmed);
    }

    setIsEditing(false);
  }

  /** Discards the draft title and exits edit mode without saving. */
  function cancelEditing(): void {
    isCancellingRef.current = true;
    setDraft(title);
    setIsEditing(false);
  }

  /** Handles Enter (IME-safe) to save and Escape to cancel inline title editing. */
  function handleKeyDown(event: React.KeyboardEvent<HTMLInputElement>): void {
    if (event.key === "Enter") {
      event.preventDefault();

      if (event.nativeEvent.isComposing || event.keyCode === 229) {
        return;
      }

      commitEditing();
    } else if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      cancelEditing();
    }
  }

  return (
    <header
      data-tauri-drag-region={overlayTitlebar || undefined}
      className={cn(
        "flex h-10 min-w-0 items-center gap-2 border-b px-3 py-1.5",
        needsTrafficLightInset && (isMobile ? "pl-20" : "pl-10"),
      )}
    >
      <SidebarTrigger className="shrink-0" />
      <div data-tauri-drag-region={overlayTitlebar || undefined} className="min-w-0 flex-1">
        {isEditing ? (
          <Input
            ref={inputRef}
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={handleKeyDown}
            onBlur={commitEditing}
            aria-label="Conversation title"
            className="h-7 max-w-md px-2 text-sm font-semibold"
          />
        ) : (
          <h2 data-tauri-drag-region={overlayTitlebar || undefined} className="min-w-0">
            <button
              type="button"
              onClick={startEditing}
              title="Click to rename conversation"
              className="block max-w-full truncate rounded px-1 py-0.5 text-left text-sm font-semibold hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              {title}
            </button>
          </h2>
        )}
      </div>

      <div className="flex shrink-0 items-center gap-1">
        <div className="hidden items-center gap-1 sm:flex">
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                variant="ghost"
                size="icon-xs"
                aria-label="Fork conversation"
                onClick={onFork}
                disabled={forkDisabled}
              >
                <GitForkIcon className="size-3.5" />
              </Button>
            </TooltipTrigger>
            <TooltipContent>Fork conversation</TooltipContent>
          </Tooltip>
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                variant="ghost"
                size="icon-xs"
                aria-label="Export conversation as Markdown"
                onClick={onExport}
                disabled={exportDisabled}
              >
                <DownloadIcon className="size-3.5" />
              </Button>
            </TooltipTrigger>
            <TooltipContent>Export as Markdown</TooltipContent>
          </Tooltip>
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                variant="ghost"
                size="icon-xs"
                aria-label={pinned ? "Unpin conversation" : "Pin conversation"}
                onClick={onTogglePin}
              >
                {pinned ? <PinOffIcon className="size-3.5" /> : <PinIcon className="size-3.5" />}
              </Button>
            </TooltipTrigger>
            <TooltipContent>{pinned ? "Unpin" : "Pin"}</TooltipContent>
          </Tooltip>
        </div>

        <SessionUsageMeter conversationId={conversationId} lastTurnMessageId={lastTurnMessageId} />
        <TagEditor tags={tags} existingTags={existingTags} onTagsChange={onTagsChange} />

        <div className="flex items-center sm:hidden">
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" size="icon-xs" aria-label="More conversation actions">
                <MoreHorizontalIcon className="size-4" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem onClick={onTogglePin}>
                {pinned ? <PinOffIcon className="size-4" /> : <PinIcon className="size-4" />}
                {pinned ? "Unpin conversation" : "Pin conversation"}
              </DropdownMenuItem>
              <DropdownMenuItem onClick={onFork} disabled={forkDisabled}>
                <GitForkIcon className="size-4" />
                Fork conversation
              </DropdownMenuItem>
              <DropdownMenuItem onClick={onExport} disabled={exportDisabled}>
                <DownloadIcon className="size-4" />
                Export as Markdown
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>
    </header>
  );
}
