import type { Attachment } from "#lib/types/chat";

/** Props for {@link AssistantMessageAttachments}. */
export type AssistantMessageAttachmentsProps = {
  /** Attachments emitted for an assistant message. */
  attachments: Attachment[];
};
