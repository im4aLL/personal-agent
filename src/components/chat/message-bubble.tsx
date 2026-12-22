"use client";

import {
  AlertCircleIcon,
  BotIcon,
  CheckIcon,
  CopyIcon,
  DownloadIcon,
  FileTextIcon,
  GitForkIcon,
  ImageIcon,
  Loader2Icon,
  PencilIcon,
  RefreshCwIcon,
  UserIcon,
  XIcon,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { useShowMessageIcons } from "#components/show-message-icons-provider";
import { Button } from "#components/ui/button";
import { Textarea } from "#components/ui/textarea";
import { Tooltip, TooltipContent, TooltipTrigger } from "#components/ui/tooltip";
import { downloadString } from "#lib/download";
import type { Message } from "#lib/types/chat";
import { cn } from "#lib/utils";
import { useChatStore } from "#store/chat";
import { ImageLightbox } from "./image-lightbox";
import { Markdown } from "./markdown";
import { AssistantMessageAttachments } from "./message-attachments";
import { ThinkingBlock } from "./thinking-block";
import { ToolActivity } from "./tool-activity";

/**
 * Formats a message timestamp concisely for display (time only for today, short date and time otherwise).
 *
 * @param timestamp - Message creation date.
 */
function formatMessageTime(timestamp: Date): string {
  const date = new Date(timestamp);
  const now = new Date();
  const isToday =
    date.getFullYear() === now.getFullYear() &&
    date.getMonth() === now.getMonth() &&
    date.getDate() === now.getDate();

  if (isToday) {
    return new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" }).format(date);
  }

  return new Intl.DateTimeFormat(undefined, {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  }).format(date);
}

/**
 * Formats a message timestamp in full for tooltip display.
 *
 * @param timestamp - Message creation date.
 */
function formatFullTimestamp(timestamp: Date): string {
  return new Intl.DateTimeFormat(undefined, {
    dateStyle: "medium",
    timeStyle: "medium",
  }).format(new Date(timestamp));
}

interface MessageBubbleProps {
  message: Message;
  isGenerating?: boolean;
  onRetry?: () => void;
  onRegenerate?: () => void;
  onEdit?: (content: string) => void;
  /**
   * Creates a fork of the conversation ending at this message.
   * Omitted when forking is not allowed (busy conversation or error bubble), so
   * the action is not rendered at all instead of showing a dead button.
   */
  onFork?: () => void;
}

export function MessageBubble({
  message,
  isGenerating = false,
  onRetry,
  onRegenerate,
  onEdit,
  onFork,
}: MessageBubbleProps) {
  const isUser = message.role === "user";
  const isStreaming = message.status === "streaming";
  const isError = message.status === "error";
  const { showMessageIcons } = useShowMessageIcons();
  // Per-message selector: only this bubble re-renders when its own turn calls
  // tools, so a streaming turn never re-renders the whole message list.
  const toolActivity = useChatStore((state) => state.messageToolActivity[message.id]);

  const [copied, setCopied] = useState(false);
  const [isEditing, setIsEditing] = useState(false);
  const [editValue, setEditValue] = useState(message.content);
  const [previewImage, setPreviewImage] = useState<{ src: string; alt: string } | null>(null);
  const copyTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (copyTimeoutRef.current !== null) {
        clearTimeout(copyTimeoutRef.current);
      }
    };
  }, []);

  /** Copies the message content to the clipboard and briefly flips the icon to a checkmark. */
  async function handleCopy() {
    try {
      await navigator.clipboard.writeText(message.content);
      setCopied(true);
      toast.success("Copied to clipboard");

      if (copyTimeoutRef.current !== null) {
        clearTimeout(copyTimeoutRef.current);
      }

      copyTimeoutRef.current = setTimeout(() => {
        setCopied(false);
        copyTimeoutRef.current = null;
      }, 2000);
    } catch {
      toast.error("Failed to copy");
    }
  }

  function handleEditStart() {
    setEditValue(message.content);
    setIsEditing(true);
  }

  function handleEditSave() {
    const trimmed = editValue.trim();
    if (trimmed && trimmed !== message.content) {
      onEdit?.(trimmed);
    }
    setIsEditing(false);
  }

  function handleEditCancel() {
    setIsEditing(false);
  }

  function handleEditKeyDown(event: React.KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      handleEditSave();
    } else if (event.key === "Escape") {
      handleEditCancel();
    }
  }

  async function handleDownload() {
    const timestamp = new Date(message.createdAt).toISOString().replace(/[:.]/g, "-").slice(0, 19);
    const filename = `response-${timestamp}`;
    try {
      const saved = await downloadString(message.content, filename, "text/markdown");
      if (saved) {
        toast.success("Downloaded as Markdown");
      }
    } catch {
      toast.error("Failed to download");
    }
  }

  return (
    <div className={cn("flex gap-3 py-4", isUser ? "justify-end" : "justify-start")}>
      {!isUser && showMessageIcons && (
        <div className="mt-1 flex size-7 shrink-0 items-center justify-center rounded-md bg-secondary text-secondary-foreground">
          <BotIcon className="size-4" />
        </div>
      )}

      <div
        className={cn(
          "group/message flex min-w-0 max-w-[85%] flex-col gap-1",
          isUser ? "items-end" : "items-start",
        )}
      >
        {isEditing && isUser ? (
          <div className="flex w-full min-w-64 flex-col gap-2">
            <Textarea
              value={editValue}
              onChange={(event) => setEditValue(event.target.value)}
              onKeyDown={handleEditKeyDown}
              rows={3}
              className="min-h-20 resize-none"
              autoFocus
              aria-label="Edit message"
            />
            <div className="flex justify-end gap-2">
              <Button type="button" size="sm" variant="secondary" onClick={handleEditCancel}>
                <XIcon className="mr-1 size-3" />
                Cancel
              </Button>
              <Button type="button" size="sm" onClick={handleEditSave} disabled={!editValue.trim()}>
                Save
              </Button>
            </div>
          </div>
        ) : (
          <>
            <div
              className={cn(
                "relative min-w-0 max-w-full rounded-2xl px-4 py-3 cursor-text select-text",
                isUser
                  ? "bg-primary text-primary-foreground rounded-br-sm dark:bg-secondary-foreground/10 dark:text-secondary-foreground"
                  : "bg-secondary text-secondary-foreground rounded-bl-sm",
                isError && "border border-destructive/50 bg-destructive/10",
              )}
            >
              {isError && (
                <div className="mb-2 flex items-center gap-1.5 text-sm font-medium text-destructive">
                  <AlertCircleIcon className="size-4" />
                  Error
                </div>
              )}
              {message.reasoning && (
                <ThinkingBlock
                  key={`${message.id}-${isStreaming}`}
                  content={message.reasoning.content}
                  defaultCollapsed={isStreaming ? false : (message.reasoning.isCollapsed ?? true)}
                />
              )}
              {!isUser && toolActivity && <ToolActivity calls={toolActivity.calls} />}
              {isUser && message.attachments && message.attachments.length > 0 && (
                <div className="mb-2 flex flex-wrap gap-2">
                  {message.attachments.map((attachment) => (
                    <div
                      key={attachment.id}
                      className="flex items-center gap-2 rounded-md bg-black/10 dark:bg-white/10 p-2 text-xs"
                    >
                      {attachment.type.startsWith("image/") && attachment.data ? (
                        <button
                          type="button"
                          onClick={() =>
                            setPreviewImage({
                              src: attachment.data as string,
                              alt: attachment.name,
                            })
                          }
                          aria-label={`Preview ${attachment.name}`}
                          className="shrink-0 cursor-zoom-in rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                        >
                          <img
                            src={attachment.data}
                            alt={attachment.name}
                            className="size-8 rounded object-cover"
                          />
                        </button>
                      ) : (
                        <div className="flex size-8 items-center justify-center rounded bg-black/20 dark:bg-white/20">
                          {attachment.type.startsWith("image/") ? (
                            <ImageIcon className="size-4" />
                          ) : (
                            <FileTextIcon className="size-4" />
                          )}
                        </div>
                      )}
                      <span className="max-w-40 truncate">{attachment.name}</span>
                    </div>
                  ))}
                </div>
              )}
              {!isUser && message.attachments && message.attachments.length > 0 && (
                <AssistantMessageAttachments attachments={message.attachments} />
              )}
              <Markdown className={cn("[&_p:last-child]:mb-0", isUser && "prose-invert")}>
                {message.content}
              </Markdown>
              {isStreaming && (
                <span className="ml-1 inline-flex h-4 w-4 align-middle">
                  <Loader2Icon className="size-4 animate-spin text-muted-foreground" />
                </span>
              )}
              {message.error && <p className="mt-2 text-xs text-destructive">{message.error}</p>}
            </div>

            {!isUser && message.model && (
              <p className="text-xs text-muted-foreground">
                {message.model.providerName} / {message.model.modelName}
                {message.thinkingLevel && message.thinkingLevel !== "off"
                  ? ` - Thinking: ${message.thinkingLevel}`
                  : ""}
              </p>
            )}

            <div className="flex items-center gap-2 text-[11px] text-muted-foreground/80">
              <time
                dateTime={new Date(message.createdAt).toISOString()}
                title={formatFullTimestamp(message.createdAt)}
              >
                {formatMessageTime(message.createdAt)}
              </time>
              {message.editedAt && <span>Edited</span>}
            </div>

            <div
              className={cn(
                "flex items-center gap-0.5 opacity-0 transition-opacity",
                "group-hover/message:opacity-100",
                // Keyboard focus reveals the row too, so the actions stay
                // reachable without a pointer.
                "focus-within:opacity-100",
              )}
            >
              {isUser && onEdit && (
                <Tooltip>
                  <TooltipTrigger asChild>
                    <Button
                      variant="ghost"
                      size="icon-xs"
                      aria-label="Edit message"
                      onClick={handleEditStart}
                      disabled={isGenerating}
                    >
                      <PencilIcon className="size-3" />
                    </Button>
                  </TooltipTrigger>
                  <TooltipContent>Edit</TooltipContent>
                </Tooltip>
              )}

              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    variant="ghost"
                    size="icon-xs"
                    aria-label={copied ? "Copied" : "Copy message"}
                    onClick={() => void handleCopy()}
                  >
                    {copied ? (
                      <CheckIcon className="size-3 text-emerald-500" />
                    ) : (
                      <CopyIcon className="size-3" />
                    )}
                  </Button>
                </TooltipTrigger>
                <TooltipContent>{copied ? "Copied" : "Copy"}</TooltipContent>
              </Tooltip>

              {!isUser && !isError && (
                <Tooltip>
                  <TooltipTrigger asChild>
                    <Button
                      variant="ghost"
                      size="icon-xs"
                      aria-label="Download as Markdown"
                      onClick={handleDownload}
                    >
                      <DownloadIcon className="size-3" />
                    </Button>
                  </TooltipTrigger>
                  <TooltipContent>Download .md</TooltipContent>
                </Tooltip>
              )}

              {!isUser && isError && onRetry && (
                <Tooltip>
                  <TooltipTrigger asChild>
                    <Button
                      variant="ghost"
                      size="icon-xs"
                      aria-label="Retry generation"
                      onClick={onRetry}
                    >
                      <RefreshCwIcon className="size-3" />
                    </Button>
                  </TooltipTrigger>
                  <TooltipContent>Retry</TooltipContent>
                </Tooltip>
              )}

              {!isUser && !isError && onRegenerate && (
                <Tooltip>
                  <TooltipTrigger asChild>
                    <Button
                      variant="ghost"
                      size="icon-xs"
                      aria-label="Regenerate response"
                      onClick={onRegenerate}
                      disabled={isGenerating}
                    >
                      <RefreshCwIcon className="size-3" />
                    </Button>
                  </TooltipTrigger>
                  <TooltipContent>Regenerate</TooltipContent>
                </Tooltip>
              )}

              {onFork && (
                <Tooltip>
                  <TooltipTrigger asChild>
                    <Button
                      variant="ghost"
                      size="icon-xs"
                      aria-label="Fork conversation from here"
                      onClick={onFork}
                      disabled={isGenerating}
                    >
                      <GitForkIcon className="size-3" />
                    </Button>
                  </TooltipTrigger>
                  <TooltipContent>Fork from here</TooltipContent>
                </Tooltip>
              )}
            </div>
          </>
        )}
      </div>

      {isUser && showMessageIcons && (
        <div className="mt-1 flex size-7 shrink-0 items-center justify-center rounded-md bg-primary text-primary-foreground dark:bg-secondary-foreground/15 dark:text-secondary-foreground">
          <UserIcon className="size-4" />
        </div>
      )}

      {previewImage && (
        <ImageLightbox
          src={previewImage.src}
          alt={previewImage.alt}
          open={true}
          onOpenChange={(open) => {
            if (!open) {
              setPreviewImage(null);
            }
          }}
        />
      )}
    </div>
  );
}
