"use client";

import { DownloadIcon, GitForkIcon, PinIcon, PinOffIcon } from "lucide-react";
import { Button } from "#components/ui/button";
import { SidebarTrigger } from "#components/ui/sidebar";
import { Tooltip, TooltipContent, TooltipTrigger } from "#components/ui/tooltip";
import { SessionUsageMeter } from "./session-usage-meter";
import { TagEditor } from "./tag-editor";

interface ChatHeaderProps {
  title: string;
  pinned: boolean;
  tags: string[];
  existingTags: string[];
  onTagsChange: (tags: string[]) => void;
  onTogglePin: () => void;
  /** Creates a fork of the whole conversation. */
  onFork: () => void;
  /** Disables the fork button while the conversation has nothing to copy or is busy. */
  forkDisabled?: boolean;
  /** Saves the whole conversation as a Markdown file through the native save dialog. */
  onExport: () => void;
  /**
   * Disables the export button while an export is in flight, or the conversation
   * is busy, loading, or empty.
   */
  exportDisabled?: boolean;
  /** Selected conversation, whose latest turn the usage meter describes. */
  conversationId: string;
  /** Id of that conversation's last assistant message, or `null` when it has none. */
  lastTurnMessageId: string | null;
}

export function ChatHeader({
  title,
  pinned,
  tags,
  existingTags,
  onTagsChange,
  onTogglePin,
  onFork,
  forkDisabled = false,
  onExport,
  exportDisabled = false,
  conversationId,
  lastTurnMessageId,
}: ChatHeaderProps) {
  return (
    <header className="flex items-center gap-2 border-b px-4 py-3">
      <SidebarTrigger />
      <h2 className="min-w-0 truncate text-sm font-semibold flex-1">{title}</h2>
      <div className="flex shrink-0 items-center gap-1">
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
        <SessionUsageMeter conversationId={conversationId} lastTurnMessageId={lastTurnMessageId} />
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
        <TagEditor tags={tags} existingTags={existingTags} onTagsChange={onTagsChange} />
      </div>
    </header>
  );
}
