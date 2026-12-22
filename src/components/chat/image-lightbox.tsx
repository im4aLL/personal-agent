"use client";

import { DownloadIcon } from "lucide-react";
import { toast } from "sonner";
import { Button } from "#components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "#components/ui/dialog";
import { downloadImage, sanitizeFilename } from "#lib/download";
import type { ImageLightboxProps } from "./image-lightbox.types";

/**
 * Displays a modal dialog previewing a full-size image with caption and download action.
 *
 * @param props - Lightbox image source, caption, and dialog visibility controls.
 */
export function ImageLightbox({ src, alt, open, onOpenChange }: ImageLightboxProps) {
  const caption = alt?.trim() || "Image preview";

  /** Downloads the currently previewed image via the native save dialog. */
  async function handleDownload(): Promise<void> {
    if (!src) {
      return;
    }

    try {
      const saved = await downloadImage(src, sanitizeFilename(alt || "image"));

      if (saved) {
        toast.success("Image saved");
      }
    } catch {
      toast.error("Failed to download image");
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[90vh] flex-col gap-4 p-4 sm:max-w-4xl">
        <DialogHeader className="min-w-0 pr-8 text-left">
          <DialogTitle className="truncate text-sm font-medium">{caption}</DialogTitle>
          <DialogDescription className="sr-only">Full-size preview of {caption}</DialogDescription>
        </DialogHeader>
        <div className="flex min-h-0 flex-1 items-center justify-center overflow-auto rounded-md bg-muted/40 p-2">
          <img
            src={src}
            alt={caption}
            className="max-h-[70vh] w-auto max-w-full rounded object-contain"
          />
        </div>
        <DialogFooter className="sm:justify-end">
          <Button type="button" variant="outline" size="sm" onClick={() => void handleDownload()}>
            <DownloadIcon className="mr-1.5 size-3.5" />
            Download
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
