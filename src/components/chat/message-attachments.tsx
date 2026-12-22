"use client";

import { DownloadIcon, FileTextIcon, ImageIcon } from "lucide-react";
import { toast } from "sonner";
import { Button } from "#components/ui/button";
import { dataUrlToBytes, downloadBytes } from "#lib/download";
import { rasterizeSvgDataUrlToPng } from "#lib/svg-rasterize";
import type { Attachment } from "#lib/types/chat";
import type { AssistantMessageAttachmentsProps } from "./message-attachments.types";

/**
 * Decodes an image attachment data URL and saves it via the native save dialog.
 *
 * @param attachment - Assistant attachment containing image data.
 */
async function handleDownloadAttachment(attachment: Attachment): Promise<void> {
  if (!attachment.data) {
    toast.error("Image data is no longer available");
    return;
  }

  const decoded = dataUrlToBytes(attachment.data);

  if (!decoded) {
    toast.error("Failed to decode image");
    return;
  }

  try {
    const saved = await downloadBytes(
      decoded.bytes,
      attachment.name,
      attachment.type || decoded.mimeType,
    );

    if (saved) {
      toast.success(attachment.type === "image/svg+xml" ? "SVG saved" : "Image saved");
    }
  } catch {
    toast.error(
      attachment.type === "image/svg+xml" ? "Failed to save SVG" : "Failed to save image",
    );
  }
}

/**
 * Rasterizes an SVG attachment to PNG bytes and saves it via the native save dialog.
 *
 * @param attachment - Assistant attachment containing SVG data.
 */
async function handleDownloadSvgAsPng(attachment: Attachment): Promise<void> {
  if (!attachment.data) {
    toast.error("SVG data is no longer available");
    return;
  }

  let pngBytes: Uint8Array;

  try {
    pngBytes = await rasterizeSvgDataUrlToPng(attachment.data);
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    toast.error(`Failed to rasterize SVG to PNG: ${detail}`);
    return;
  }

  try {
    const saved = await downloadBytes(pngBytes, attachment.name, "image/png");

    if (saved) {
      toast.success("PNG saved");
    }
  } catch {
    toast.error("Failed to save PNG");
  }
}

/**
 * Renders generated image previews with download buttons (and fallback chips) for assistant messages.
 *
 * @param props - Component props containing the assistant message attachments.
 * @returns Rendered attachment list.
 */
export function AssistantMessageAttachments({ attachments }: AssistantMessageAttachmentsProps) {
  return (
    <div className="mb-3 flex flex-col gap-3">
      {attachments.map((attachment) =>
        attachment.type.startsWith("image/") && attachment.data ? (
          <div key={attachment.id} className="overflow-hidden rounded-lg border bg-background/60">
            <img
              src={attachment.data}
              alt={attachment.name}
              className="max-h-96 w-auto max-w-full object-contain"
            />
            <div className="flex items-center justify-between gap-2 border-t px-2.5 py-1.5 text-xs text-muted-foreground">
              <span className="max-w-60 truncate">{attachment.name}</span>
              {attachment.type === "image/svg+xml" ? (
                <div className="flex items-center gap-1">
                  <Button
                    type="button"
                    variant="ghost"
                    size="xs"
                    aria-label={`Download ${attachment.name} as SVG`}
                    onMouseUp={(event) => event.stopPropagation()}
                    onClick={() => void handleDownloadAttachment(attachment)}
                  >
                    <DownloadIcon className="mr-1 size-3" />
                    Download SVG
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="xs"
                    aria-label={`Download ${attachment.name} as PNG`}
                    onMouseUp={(event) => event.stopPropagation()}
                    onClick={() => void handleDownloadSvgAsPng(attachment)}
                  >
                    <DownloadIcon className="mr-1 size-3" />
                    Download PNG
                  </Button>
                </div>
              ) : (
                <Button
                  type="button"
                  variant="ghost"
                  size="xs"
                  aria-label={`Download ${attachment.name}`}
                  onMouseUp={(event) => event.stopPropagation()}
                  onClick={() => void handleDownloadAttachment(attachment)}
                >
                  <DownloadIcon className="mr-1 size-3" />
                  Download
                </Button>
              )}
            </div>
          </div>
        ) : (
          <div
            key={attachment.id}
            className="flex items-center gap-2 rounded-md bg-background/60 p-2 text-xs"
          >
            <div className="flex size-8 items-center justify-center rounded bg-muted">
              {attachment.type.startsWith("image/") ? (
                <ImageIcon className="size-4" />
              ) : (
                <FileTextIcon className="size-4" />
              )}
            </div>
            <span className="max-w-48 truncate">{attachment.name}</span>
          </div>
        ),
      )}
    </div>
  );
}
