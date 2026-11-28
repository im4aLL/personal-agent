"use client";

import { useCallback, useRef, useState } from "react";
import { toast } from "sonner";
import { isConversationBusy } from "#lib/conversation-busy";
import { downloadString } from "#lib/download";
import { buildExportFilename, formatConversationMarkdown } from "#lib/export-conversation";
import { selectSelectedConversation, useChatStore } from "#store/chat";

/**
 * Exposes the header's export action plus whether it is allowed right now.
 *
 * The hook owns the whole orchestration - busy guard, empty guard, the lazy
 * message load, the pure formatting, the save dialog, and the toasts - so the
 * header only renders a button and the Markdown document stays a pure function.
 * Nothing here writes to Turso or localStorage: the single write is the user
 * chosen file through `downloadString`.
 *
 * @returns `exportConversation` saves the selected conversation as Markdown,
 *   and `canExport` reports whether the button should be enabled. It mirrors
 *   the fork guard, so both header actions agree about busy state, and it stays
 *   `true` for a conversation whose messages are not loaded yet, because
 *   clicking it loads them first.
 */
export function useExportConversation() {
  const conversation = useChatStore(selectSelectedConversation);
  // Plain ref, not state: a save dialog takes far longer than a render, so a
  // second click must be rejected synchronously instead of opening a second
  // dialog before React re-renders the disabled button.
  const isExportingRef = useRef(false);
  // Reactive mirror of the ref, so the button actually re-renders as disabled
  // while the dialog is open and re-enables when it closes.
  const [isExporting, setIsExporting] = useState(false);
  // One snapshot per question: the selector resolves the selected conversation
  // itself, so the streaming check reads that snapshot's messages instead of the
  // messages from a different render.
  const isBusy = useChatStore((state) => {
    const selected = selectSelectedConversation(state);

    return selected ? isConversationBusy(state, selected.id, selected.messages) : false;
  });
  const isMessagesLoaded = useChatStore((state) => {
    const selected = selectSelectedConversation(state);

    return selected ? state.loadedConversationIds.has(selected.id) : false;
  });

  /**
   * Saves the selected conversation as a single Markdown file.
   *
   * Every exit path is deliberate: no selection and a conversation deleted
   * during the load return silently, a busy conversation is refused with a
   * toast instead of writing a mid-turn snapshot, an empty conversation is
   * refused with a toast instead of writing an empty document, a cancelled save
   * dialog produces no toast at all, and a load or write failure produces one
   * error toast.
   *
   * The messages are loaded on demand when the conversation was never loaded,
   * and the store state is re-read afterwards because the store swallows load
   * errors: the promise always resolves, so `loadedConversationIds` is the only
   * honest answer to whether the load succeeded. The target is then resolved by
   * id, so the saved file always belongs to the clicked conversation: switching
   * conversations during the load still exports the clicked one, and two
   * transcripts can never be mixed. Deleting it during the load returns
   * silently.
   */
  const exportConversation = useCallback(async () => {
    if (isExportingRef.current) {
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

    isExportingRef.current = true;
    setIsExporting(true);

    try {
      if (!state.loadedConversationIds.has(current.id)) {
        await state.loadMessagesForConversation(current.id);
      }

      // Re-read state after the await: the load lives in the store and the
      // conversation may have been deleted (or another one selected) since the
      // click. Resolving by the clicked id keeps the saved file and the clicked
      // conversation the same one.
      const latestState = useChatStore.getState();
      const target = latestState.conversations.find((item) => item.id === current.id);

      if (!target) {
        return;
      }

      // A failed load never adds the id to the loaded set, so this is the only
      // way to tell a load failure from an empty conversation and refuse to
      // write a partial or empty document.
      if (!latestState.loadedConversationIds.has(target.id)) {
        toast.error("Failed to load conversation", {
          description: "Its messages could not be read. Try again.",
        });
        return;
      }

      // The single empty check: it runs after the load, so it covers both an
      // already loaded conversation and one that turned out empty once its
      // messages arrived. The formatter is only reachable past this point, with
      // a loaded and non-empty list.
      if (target.messages.length === 0) {
        toast.error("Nothing to export yet", {
          description: "Send a message in this conversation first.",
        });
        return;
      }

      const markdown = formatConversationMarkdown(target);
      const filename = buildExportFilename(target.title, target.updatedAt);
      const saved = await downloadString(markdown, filename, "text/markdown");

      if (saved) {
        toast.success("Conversation exported");
      }
    } catch (error) {
      // The awaited part is the save dialog and the file write, so a throw here
      // is a real failure the user should hear about. The dialog itself already
      // writes nothing when it is cancelled, and a cancel resolves `false`
      // instead of throwing, so it never reaches this branch.
      if (import.meta.env.DEV) {
        // eslint-disable-next-line no-console
        console.error("[personal-agent] export conversation failed", error);
      }

      toast.error("Failed to export conversation");
    } finally {
      isExportingRef.current = false;
      setIsExporting(false);
    }
  }, []);

  const canExport =
    conversation !== null &&
    !isExporting &&
    !isBusy &&
    (!isMessagesLoaded || conversation.messages.length > 0);

  return { exportConversation, canExport };
}
