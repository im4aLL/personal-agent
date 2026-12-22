import { tool } from "ai";
import { z } from "zod";
import { sanitizeFilename } from "#lib/download";
import type { CreateSvgToolOptions, CreateSvgToolResult } from "./create-svg.types";
import { sanitizeSvg } from "./svg-sanitize";

const MAX_SVG_DIMENSION = 4096;
const BASE64_CHUNK_SIZE = 0x8000;

/**
 * Creates the `createSvg` tool that sanitizes model-authored SVG markup and attaches it out-of-band.
 *
 * @param options - Callback for emitting the sanitized SVG attachment outside LLM context.
 * @returns An AI SDK tool returning only a compact summary.
 */
export function createSvgTool(options: CreateSvgToolOptions) {
  const { onImageGenerated } = options;

  return tool({
    description:
      "Create a local SVG vector graphic (diagram, chart, icon, badge, wireframe, or simple " +
      "illustration) and attach it inline to your assistant message for preview and download " +
      "as SVG or PNG. Works locally without an image generation API key. Provide complete, " +
      "self-contained <svg> markup without scripts, external links, or inline event handlers. " +
      "Returns only a compact summary without raw SVG markup.",
    inputSchema: z.object({
      svg: z.string().describe("Complete self-contained SVG markup starting with <svg ...>"),
      title: z
        .string()
        .optional()
        .describe("Optional short title used in the summary and default filename"),
      filename: z.string().optional().describe("Optional desired filename without extension"),
      width: z.number().optional().describe("Optional explicit SVG width in pixels (1-4096)"),
      height: z.number().optional().describe("Optional explicit SVG height in pixels (1-4096)"),
    }),
    execute: async (
      { svg, title, filename, width, height },
      { abortSignal },
    ): Promise<CreateSvgToolResult> => {
      if (abortSignal?.aborted) {
        return { error: "SVG generation cancelled." };
      }

      const dimensionError =
        validateDimension("width", width) ?? validateDimension("height", height);

      if (dimensionError) {
        return { error: dimensionError };
      }

      let sanitized: ReturnType<typeof sanitizeSvg>;

      try {
        sanitized = sanitizeSvg(svg, { width, height });
      } catch (error) {
        return { error: `Failed to sanitize SVG: ${toErrorMessage(error)}` };
      }

      if ("error" in sanitized) {
        return { error: sanitized.error };
      }

      if (abortSignal?.aborted) {
        return { error: "SVG generation cancelled." };
      }

      const base64 = encodeUtf8ToBase64(sanitized.svg);
      const attachmentId = `svg-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      const trimmedTitle = title?.trim() || undefined;
      const safeName = buildSvgFilename(filename, trimmedTitle);

      onImageGenerated?.({
        id: attachmentId,
        name: safeName,
        mimeType: "image/svg+xml",
        size: sanitized.bytes,
        dataUrl: `data:image/svg+xml;base64,${base64}`,
      });

      return {
        generated: true,
        ...(trimmedTitle ? { title: trimmedTitle } : {}),
        mimeType: "image/svg+xml",
        bytes: sanitized.bytes,
      };
    },
  });
}

/**
 * Validates an optional SVG pixel dimension.
 *
 * @param label - Parameter name shown in error messages.
 * @param value - Optional numeric dimension.
 * @returns Error message when invalid, or `null` when valid or omitted.
 */
function validateDimension(label: string, value: number | undefined): string | null {
  if (value === undefined) {
    return null;
  }

  if (!Number.isFinite(value) || value <= 0 || value > MAX_SVG_DIMENSION) {
    return `SVG ${label} must be a positive number no larger than ${MAX_SVG_DIMENSION} pixels.`;
  }

  return null;
}

/**
 * Encodes a UTF-8 string into base64 without failing on non-ASCII characters.
 *
 * @param text - UTF-8 string to encode.
 * @returns Base64-encoded string.
 */
function encodeUtf8ToBase64(text: string): string {
  const bytes = new TextEncoder().encode(text);
  const chunks: string[] = [];

  for (let offset = 0; offset < bytes.length; offset += BASE64_CHUNK_SIZE) {
    const slice = bytes.subarray(offset, offset + BASE64_CHUNK_SIZE);
    chunks.push(String.fromCharCode(...slice));
  }

  return btoa(chunks.join(""));
}

/**
 * Builds a sanitized filename stem without the `.svg` extension.
 *
 * @param filename - Optional explicit filename parameter.
 * @param title - Optional SVG title fallback.
 * @returns Sanitized filename stem.
 */
function buildSvgFilename(filename?: string, title?: string): string {
  const raw = filename?.trim() || title?.trim() || "";
  const slug = sanitizeFilename(
    raw
      .replace(/\.svg$/i, "")
      .toLowerCase()
      .replace(/\s+/g, "-"),
  ).slice(0, 48);

  return slug && slug !== "untitled" ? slug : `generated-svg-${Date.now()}`;
}

/**
 * Converts an unknown thrown value into a readable message string.
 *
 * @param error - Caught error value.
 * @returns Error message text.
 */
function toErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
