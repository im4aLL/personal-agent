import type { Dispatch, KeyboardEvent, SetStateAction } from "react";
import type { Attachment } from "#lib/types/chat";
import type { TurnOutcome } from "./chat-turn-runner.types";

/**
 * One entry of the slash-command autocomplete list.
 *
 * It mirrors the agents store shape closely enough for the composer to render a
 * skill or agent without importing the store types here.
 */
export type SlashItem =
  | { kind: "skill"; id: string; name: string; description?: string | null }
  | { kind: "agent"; id: string; name: string; description?: string | null };

/**
 * Inputs of {@link useComposerSubmit}.
 *
 * The composer owns its text, attachments, and one-shot consent as component
 * state, so they are passed in instead of being duplicated by the hook.
 */
export type UseComposerSubmitOptions = {
  /** Current composer text. */
  value: string;
  /** Attachments currently attached to the composer. */
  attachments: Attachment[];
  /** Whether the one-shot subagent consent is on. */
  allowSubagents: boolean;
  /** Whether the one-shot forgetting consent is on. */
  allowForgetting: boolean;
  /** Whether a turn is running in the visible conversation. */
  isGenerating: boolean;
  /** Whether a manual compaction is running in the visible conversation. */
  isCompacting: boolean;
  /** Whether the visible conversation can send at all (provider, network, model). */
  canSend: boolean;
  /** Whether the slash autocomplete is open. */
  slashOpen: boolean;
  /** Filtered slash autocomplete entries, in display order. */
  slashItems: SlashItem[];
  /** Highlighted entry of the autocomplete list. */
  highlightedIndex: number;
  /** Replaces the composer text. */
  setValue: (value: string) => void;
  /** Replaces the composer attachments. */
  setAttachments: (attachments: Attachment[]) => void;
  /** Sets the one-shot subagent consent. */
  setAllowSubagents: (value: boolean) => void;
  /** Sets the one-shot forgetting consent. */
  setAllowForgetting: (value: boolean) => void;
  /** Opens or closes the slash autocomplete. */
  setSlashOpen: (open: boolean) => void;
  /** Moves the autocomplete highlight. */
  setHighlightedIndex: Dispatch<SetStateAction<number>>;
  /** Applies one autocomplete entry to the composer. */
  onSelectSlashItem: (name: string) => void;
  /**
   * Sends a message to the selected conversation immediately.
   *
   * @returns How the immediate turn ended, so the caller can keep the composer
   *   text when nothing was sent (`"blocked"`) instead of discarding it.
   */
  sendMessage: (
    content: string,
    attachments?: Attachment[],
    options?: { allowSubagents?: boolean; allowForgetting?: boolean },
  ) => Promise<TurnOutcome>;
  /**
   * Queues a message behind the running turn.
   *
   * @returns `true` when the item is waiting in the queue, `false` when it was
   *   rejected (a full queue or no selected conversation), so the caller can
   *   keep the composer text instead of losing it.
   */
  enqueueMessage: (
    content: string,
    attachments?: Attachment[],
    options?: { allowSubagents?: boolean; allowForgetting?: boolean },
  ) => boolean;
};

/**
 * Outputs of {@link useComposerSubmit}: the two handlers the composer wires up.
 */
export type UseComposerSubmitResult = {
  /**
   * Validates the composer and either sends it or queues it, clearing it when
   * the submission is accepted and restoring it when an immediate send reports
   * `blocked`.
   */
  submitComposer: () => void;
  /** Routes the composer's keyboard shortcuts, including Enter and the slash list. */
  handleKeyDown: (event: KeyboardEvent<HTMLTextAreaElement>) => void;
};
