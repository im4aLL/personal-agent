/** Props for {@link ChatHeader}. */
export interface ChatHeaderProps {
  /** Active conversation title. */
  title: string;
  /** Whether the conversation is pinned in the sidebar. */
  pinned: boolean;
  /** Tags assigned to the conversation. */
  tags: string[];
  /** Existing tags across all conversations for autocomplete suggestions. */
  existingTags: string[];
  /** Callback fired when the conversation's tags change. */
  onTagsChange: (tags: string[]) => void;
  /** Callback fired to pin or unpin the conversation. */
  onTogglePin: () => void;
  /** Callback fired when the user commits an inline title rename. */
  onRename: (title: string) => void;
  /** Creates a fork of the whole conversation. */
  onFork: () => void;
  /** Disables the fork button while the conversation has nothing to copy or is busy. */
  forkDisabled?: boolean;
  /** Saves the whole conversation as a Markdown file through the native save dialog. */
  onExport: () => void;
  /** Disables the export button while an export is in flight, or the conversation is busy, loading, or empty. */
  exportDisabled?: boolean;
  /** Selected conversation, whose latest turn the usage meter describes. */
  conversationId: string;
  /** Id of that conversation's last assistant message, or `null` when it has none. */
  lastTurnMessageId: string | null;
}
