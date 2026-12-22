"use client";

import { useMemo } from "react";
import { useChatWidth } from "#components/chat-width-provider";
import { useExportConversation } from "#hooks/use-export-conversation";
import { useForkConversation } from "#hooks/use-fork-conversation";
import { selectSelectedConversation, useChatStore } from "#store/chat";
import { ChatHeader } from "./chat-header";
import { EmptyState } from "./empty-state";
import { MessageInput } from "./message-input";
import { MessageList } from "./message-list";

export function ChatArea() {
  const selectedConversation = useChatStore(selectSelectedConversation);
  const conversations = useChatStore((state) => state.conversations);
  const providers = useChatStore((state) => state.providers);
  const setConversationTags = useChatStore((state) => state.setConversationTags);
  const togglePin = useChatStore((state) => state.togglePin);
  const renameConversation = useChatStore((state) => state.renameConversation);
  const { fixedWidth } = useChatWidth();
  const { forkConversation, forkFromMessage, canFork } = useForkConversation();
  const { exportConversation, canExport } = useExportConversation();

  const existingTags = useMemo(() => {
    const all = new Set<string>();
    for (const conv of conversations) {
      for (const tag of conv.tags) {
        all.add(tag);
      }
    }
    return Array.from(all).sort();
  }, [conversations]);

  if (!selectedConversation) {
    return <EmptyState providers={providers} />;
  }

  // The meter shows a latest-turn record only for the message it belongs to, so
  // the id of the last assistant message is resolved here, where the selected
  // conversation's messages are already known.
  const lastMessage = selectedConversation.messages[selectedConversation.messages.length - 1];
  const lastTurnMessageId = lastMessage?.role === "assistant" ? lastMessage.id : null;

  return (
    <div className="flex min-h-0 flex-1 flex-col min-w-0">
      <ChatHeader
        key={`header-${selectedConversation.id}`}
        title={selectedConversation.title}
        pinned={selectedConversation.pinned}
        tags={selectedConversation.tags}
        existingTags={existingTags}
        onTagsChange={(tags) => setConversationTags(selectedConversation.id, tags)}
        onTogglePin={() => togglePin(selectedConversation.id)}
        onRename={(title) => renameConversation(selectedConversation.id, title)}
        onFork={forkConversation}
        forkDisabled={!canFork}
        onExport={exportConversation}
        exportDisabled={!canExport}
        conversationId={selectedConversation.id}
        lastTurnMessageId={lastTurnMessageId}
      />
      <MessageList
        key={`messages-${selectedConversation.id}`}
        conversation={selectedConversation}
        fixedWidth={fixedWidth}
        onForkFromMessage={canFork ? forkFromMessage : undefined}
      />
      <MessageInput key={`input-${selectedConversation.id}`} />
    </div>
  );
}
