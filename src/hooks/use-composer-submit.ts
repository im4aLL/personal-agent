import { type KeyboardEvent, useCallback } from "react";
import { toast } from "sonner";
import type {
  UseComposerSubmitOptions,
  UseComposerSubmitResult,
} from "./use-composer-submit.types";

/**
 * Hard limit of one composer submission, shared with the textarea's `maxLength`.
 *
 * It bounds a single message, not the conversation, and applies to both the
 * immediate send and the queued item.
 */
export const MAX_MESSAGE_LENGTH = 50000;

/**
 * Owns the composer's submit decision and its keyboard branching.
 *
 * It keeps the one rule that ties the composer to the queue in one place: while
 * a turn is running, the same validated submission becomes a queued item
 * instead of being blocked by a disabled textarea. Everything else (value,
 * attachments, slash list state) stays in the component, so this hook holds no
 * state and only decides what one submission does.
 *
 * The composer is only cleared once the submission is actually accepted. A
 * rejected enqueue (a full queue) keeps the text, and an immediate send that
 * reports `"blocked"` puts the text and attachments back, with one toast
 * explaining why nothing went out. Consent is not part of a submission: the
 * subagent and forgetting switches live in Settings and are read when a turn
 * starts.
 *
 * The immediate send is cleared optimistically rather than after its outcome:
 * `sendMessage` resolves only when the whole turn (and its queue drain) is over,
 * so waiting for it would leave the sent text in the textarea for the entire
 * turn and invite a duplicate enqueue. A `"blocked"` outcome resolves before any
 * turn starts, so restoring the composer is what actually keeps the text.
 *
 * @param options - Composer state, its setters, and the send/queue actions.
 * @returns The submit handler and the textarea key handler.
 */
export function useComposerSubmit({
  value,
  attachments,
  isGenerating,
  isCompacting,
  canSend,
  slashOpen,
  slashItems,
  highlightedIndex,
  setValue,
  setAttachments,
  setSlashOpen,
  setHighlightedIndex,
  onSelectSlashItem,
  sendMessage,
  enqueueMessage,
}: UseComposerSubmitOptions): UseComposerSubmitResult {
  const submitComposer = useCallback(() => {
    const trimmed = value.trim();
    const hasAttachments = attachments.length > 0;

    // Length is not re-checked here: the textarea already enforces
    // `MAX_MESSAGE_LENGTH` through `maxLength`.
    if ((!trimmed && !hasAttachments) || isCompacting || !canSend) {
      return;
    }

    const currentAttachments = [...attachments];

    // While a turn is running the same submission becomes a queued item. The raw
    // text keeps its slash prefix.
    if (isGenerating) {
      const isQueued = enqueueMessage(
        trimmed || "Hello",
        currentAttachments.length > 0 ? currentAttachments : undefined,
      );

      // The composer is only cleared once the item is actually waiting, so a
      // rejected enqueue (a full queue) keeps the text and attachments the user
      // already wrote.
      if (!isQueued) {
        return;
      }

      setValue("");
      setAttachments([]);
      return;
    }

    // Clear first, restore on `"blocked"`: the send only reports how the turn
    // ended once that turn is over, so the text cannot wait for it here. A
    // blocked send resolves before a turn starts and gets its text back below.

    /**
     * Puts back exactly what this submission cleared.
     *
     * It runs only for a `"blocked"` outcome, where no turn started, so the
     * text and attachments are returned as the user wrote them instead of being
     * replaced by whatever the composer holds by the time the promise resolves.
     */
    const restoreComposer = () => {
      setValue(value);
      setAttachments(currentAttachments);
    };

    setValue("");
    setAttachments([]);

    void (async () => {
      const outcome = await sendMessage(
        trimmed,
        currentAttachments.length > 0 ? currentAttachments : undefined,
      );

      // Nothing was added to the conversation, so the submission is kept as the
      // user wrote it instead of being silently discarded.
      if (outcome === "blocked") {
        restoreComposer();
        toast.error("Message not sent", {
          description: "The conversation is still loading. Try again in a moment.",
        });
      }
    })();
  }, [
    value,
    attachments,
    isGenerating,
    isCompacting,
    canSend,
    setValue,
    setAttachments,
    sendMessage,
    enqueueMessage,
  ]);

  const handleKeyDown = useCallback(
    (event: KeyboardEvent<HTMLTextAreaElement>) => {
      // While the slash autocomplete is open, its navigation wins over send and
      // queue: Enter selects the highlighted skill or agent.
      if (slashOpen && slashItems.length > 0) {
        if (event.key === "ArrowDown") {
          event.preventDefault();
          setHighlightedIndex((prev) => (prev + 1) % slashItems.length);
          return;
        }
        if (event.key === "ArrowUp") {
          event.preventDefault();
          setHighlightedIndex((prev) => (prev - 1 + slashItems.length) % slashItems.length);
          return;
        }
        if (event.key === "Enter" && !event.shiftKey) {
          event.preventDefault();
          const item = slashItems[highlightedIndex];
          if (item) {
            onSelectSlashItem(item.name);
          }
          return;
        }
        if (event.key === "Escape") {
          event.preventDefault();
          setSlashOpen(false);
          return;
        }
      }

      if (event.key === "Enter" && !event.shiftKey) {
        event.preventDefault();
        submitComposer();
      }
    },
    [
      slashOpen,
      slashItems,
      highlightedIndex,
      setHighlightedIndex,
      onSelectSlashItem,
      setSlashOpen,
      submitComposer,
    ],
  );

  return { submitComposer, handleKeyDown };
}
