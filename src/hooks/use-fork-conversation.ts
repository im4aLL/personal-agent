"use client";

import { useCallback, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { toast } from "sonner";
import type { Message } from "#lib/types/chat";
import type { ChatState } from "#store/chat";
import { selectSelectedConversation, useChatStore } from "#store/chat";
import { hasForkableMessages } from "#store/chat-fork";

/**
 * Reports whether a conversation cannot be copied right now.
 *
 * Forking a conversation while it is generating would copy a partial turn, and
 * forking it during a manual compaction would copy history without the summary
 * that compaction is about to write, so both block the action. A source whose
 * messages are still loading is busy too, because a fork of it would copy
 * nothing. This is the only place that decides that, so the header button and
 * the per-message action always agree.
 *
 * @param state - Current chat store state.
 * @param conversationId - Conversation being considered for a fork.
 * @param messages - Messages currently loaded for that conversation.
 * @returns `true` when the fork must be blocked.
 */
function isConversationBusy(
  state: ChatState,
  conversationId: string,
  messages: Message[],
): boolean {
  if (state.conversationActivity[conversationId]) {
    return true;
  }

  if (state.compactingConversations.has(conversationId)) {
    return true;
  }

  if (state.messagesLoading.has(conversationId)) {
    return true;
  }

  return messages.some((message) => message.status === "streaming");
}

/**
 * Exposes the two fork entry points plus whether forking is currently allowed.
 *
 * The hook owns the whole orchestration - busy guard, lazy message load, the
 * store call, and the navigation - so both UI entry points (the header Fork
 * button and the per-message "Fork from here" action) share one guard, one
 * in-flight check (a synchronous ref plus its reactive mirror), and one toast
 * path.
 *
 * @returns `forkConversation` copies the whole selected conversation,
 *   `forkFromMessage` copies it up to and including one message, and `canFork`
 *   reports whether either action is allowed right now, which includes the
 *   source holding at least one copyable message.
 */
export function useForkConversation() {
  const navigate = useNavigate();
  const source = useChatStore(selectSelectedConversation);
  // Plain ref, not state: a double click must be rejected synchronously, before
  // React re-renders the buttons with their disabled state.
  const isForkingRef = useRef(false);
  // Reactive mirror of the ref, so the disabled buttons actually re-render when
  // a fork starts and finishes instead of relying on an unrelated store change.
  const [isForking, setIsForking] = useState(false);
  // Each question is answered from one store snapshot: the selector resolves the
  // selected conversation itself, so the streaming check reads that snapshot's
  // messages instead of the messages from a different render.
  const isBusy = useChatStore((state) => {
    const selected = selectSelectedConversation(state);

    return selected ? isConversationBusy(state, selected.id, selected.messages) : false;
  });
  const isSourceLoaded = useChatStore((state) => {
    const selected = selectSelectedConversation(state);

    return selected ? state.loadedConversationIds.has(selected.id) : false;
  });

  /**
   * Copies the selected conversation up to an optional cut message.
   *
   * Silently does nothing when there is nothing to fork from (no selection, or
   * a fork already in flight), reports a toast when the source is busy, cannot
   * be loaded, no longer exists, or is empty, and navigates to `/` after a
   * successful fork. After the lazy load the existence check runs before the
   * load-failure check, because a conversation deleted mid-load fails to load
   * and must not be reported as a connection problem. An unexpected store
   * failure becomes a logged development error plus a generic toast, so the
   * click handler never leaves an unhandled rejection behind.
   *
   * @param upToMessageId - Last message to copy; omitted for a whole fork.
   */
  const runFork = useCallback(
    async (upToMessageId?: string) => {
      if (isForkingRef.current) {
        return;
      }

      const state = useChatStore.getState();
      const current = selectSelectedConversation(state);

      if (!current) {
        return;
      }

      if (isConversationBusy(state, current.id, current.messages)) {
        toast.error("Wait for the current response to finish");
        return;
      }

      isForkingRef.current = true;
      setIsForking(true);

      try {
        if (!state.loadedConversationIds.has(current.id)) {
          await state.loadMessagesForConversation(current.id);
        }

        // Re-read state after the await: the conversation may have been deleted
        // in the meantime, and the store decides with fresh state.
        const currentState = useChatStore.getState();

        // A failed load leaves the source unloaded, and the store action would
        // then return the same `null` as an empty conversation, so the failure
        // is reported here instead of as "nothing to fork". A source deleted
        // during the load cannot be loaded either, so it is checked first: it
        // is not a connection problem and must not be reported as one.
        if (!currentState.loadedConversationIds.has(current.id)) {
          const sourceExists = currentState.conversations.some(
            (conversation) => conversation.id === current.id,
          );

          if (!sourceExists) {
            toast.error("This conversation no longer exists");
            return;
          }

          toast.error("Could not load this conversation", {
            description: "Check your connection and try again.",
          });
          return;
        }

        const forkedId = currentState.forkConversation(current.id, upToMessageId ?? null);

        if (!forkedId) {
          toast.error("Nothing to fork yet", {
            description: "This conversation has no messages to copy.",
          });
          return;
        }
      } catch (error) {
        // The awaited part is store work: a throw here is not a load failure the
        // user can act on, so it is logged where the code lives and reported
        // generically instead of escaping as an unhandled rejection. Navigation
        // and the success toast stay outside this block, so a throw there cannot
        // report a fork that already succeeded as failed.
        if (import.meta.env.DEV) {
          // eslint-disable-next-line no-console
          console.error("[personal-agent] fork conversation failed", error);
        }

        toast.error("Could not fork this conversation");
        return;
      } finally {
        isForkingRef.current = false;
        setIsForking(false);
      }

      navigate("/");
      toast.success("Conversation forked");
    },
    [navigate],
  );

  /** Creates a fork of the whole selected conversation. */
  const forkConversation = useCallback(() => runFork(), [runFork]);

  /**
   * Creates a fork of the selected conversation up to and including one message.
   *
   * @param messageId - Id of the last message the fork keeps.
   */
  const forkFromMessage = useCallback((messageId: string) => runFork(messageId), [runFork]);

  const canFork =
    source !== null &&
    !isForking &&
    !isBusy &&
    (!isSourceLoaded || hasForkableMessages(source.messages));

  return { forkConversation, forkFromMessage, canFork };
}
