"use client";

import { ArrowDownIcon, Loader2Icon, MessageSquareIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Button } from "#components/ui/button";
import { useChat } from "#hooks/use-chat";
import type { Conversation } from "#lib/types/chat";
import { cn } from "#lib/utils";
import { useChatStore } from "#store/chat";
import { MessageBubble } from "./message-bubble";

interface MessageListProps {
  conversation: Conversation;
  fixedWidth: boolean;
  /**
   * Creates a fork of the conversation ending at one message.
   * Omitted when forking is not allowed, so no message renders the action.
   */
  onForkFromMessage?: (messageId: string) => void;
}

/** Renders the scrollable list of messages for a conversation. */
export function MessageList({ conversation, fixedWidth, onForkFromMessage }: MessageListProps) {
  const { retry, regenerate, editMessage, isGenerating } = useChat();
  const containerRef = useRef<HTMLDivElement>(null);
  const endRef = useRef<HTMLDivElement>(null);
  const isPinnedToBottomRef = useRef(true);
  const isProgrammaticScrollRef = useRef(false);
  const lastMessageIdRef = useRef<string | null>(null);
  const [isScrolledUp, setIsScrolledUp] = useState(false);
  const isMessagesLoading = useChatStore((state) => state.messagesLoading.has(conversation.id));

  const messages = conversation.messages;

  /** Updates bottom-pinning state as the user scrolls the message list. */
  const handleScroll = () => {
    const container = containerRef.current;

    if (!container) {
      return;
    }

    const distanceFromBottom =
      container.scrollHeight - container.scrollTop - container.clientHeight;
    const isPinned = distanceFromBottom < 48;

    if (isProgrammaticScrollRef.current) {
      if (isPinned) {
        isProgrammaticScrollRef.current = false;
      }

      return;
    }

    isPinnedToBottomRef.current = isPinned;
    setIsScrolledUp(!isPinned);
  };

  /** Releases the programmatic scroll guard when the user interrupts smooth scrolling. */
  const handleUserScrollIntent = () => {
    isProgrammaticScrollRef.current = false;
  };

  /** Smoothly scrolls the message list back to the latest message. */
  const scrollToBottom = () => {
    isProgrammaticScrollRef.current = true;
    isPinnedToBottomRef.current = true;
    setIsScrolledUp(false);
    endRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  };

  // biome-ignore lint/correctness/useExhaustiveDependencies: conversation reference changes when messages update
  useEffect(() => {
    const lastMessage = messages[messages.length - 1];
    // A newly sent user message always snaps the view back to the bottom.
    if (lastMessage && lastMessage.role === "user" && lastMessage.id !== lastMessageIdRef.current) {
      isPinnedToBottomRef.current = true;
      setIsScrolledUp(false);
    }
    lastMessageIdRef.current = lastMessage?.id ?? null;

    if (!endRef.current || !isPinnedToBottomRef.current) return;
    endRef.current.scrollIntoView({ behavior: "auto", block: "end" });
  }, [conversation]);

  if (isMessagesLoading) {
    return (
      <div className="flex min-h-0 flex-1 flex-col items-center justify-center p-8 text-center">
        <Loader2Icon className="size-6 animate-spin text-muted-foreground" />
      </div>
    );
  }

  if (messages.length === 0) {
    return (
      <div className="flex min-h-0 flex-1 flex-col items-center justify-center p-8 text-center">
        <div className="mb-4 flex size-12 items-center justify-center rounded-xl bg-muted">
          <MessageSquareIcon className="size-6 text-muted-foreground" />
        </div>
        <h2 className="text-lg font-semibold text-foreground">Start a conversation</h2>
        <p className="mt-2 max-w-sm text-sm text-muted-foreground">
          Type a message below to begin chatting with your AI assistant.
        </p>
      </div>
    );
  }

  return (
    <div className="relative flex min-h-0 flex-1 flex-col">
      <div
        ref={containerRef}
        onScroll={handleScroll}
        onWheel={handleUserScrollIntent}
        onTouchStart={handleUserScrollIntent}
        className="flex min-h-0 flex-1 flex-col overflow-x-hidden overflow-y-auto px-4 pb-4"
      >
        <div
          className={cn(
            "flex w-full min-w-0 flex-1 flex-col",
            fixedWidth && "max-w-[896px] mx-auto",
          )}
        >
          {messages.map((message) => (
            <MessageBubble
              key={message.id}
              message={message}
              isGenerating={isGenerating}
              onRetry={message.status === "error" ? retry : undefined}
              onRegenerate={
                message.role === "assistant" && message.status !== "error" ? regenerate : undefined
              }
              onEdit={
                message.role === "user" ? (content) => editMessage(message.id, content) : undefined
              }
              onFork={
                onForkFromMessage && message.status !== "error"
                  ? () => onForkFromMessage(message.id)
                  : undefined
              }
            />
          ))}
          <div ref={endRef} />
        </div>
      </div>
      {isScrolledUp && (
        <Button
          type="button"
          variant="secondary"
          size="sm"
          aria-label="Scroll to bottom"
          onClick={scrollToBottom}
          className="absolute bottom-4 left-1/2 z-10 -translate-x-1/2 rounded-full border shadow-md"
        >
          <ArrowDownIcon className="mr-1 size-3.5" />
          Scroll to bottom
        </Button>
      )}
    </div>
  );
}
