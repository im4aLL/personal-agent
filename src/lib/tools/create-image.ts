import { invoke } from "@tauri-apps/api/core";
import { tool } from "ai";
import { z } from "zod";
import { sanitizeFilename } from "#lib/download";
import { isCommandCode, PERSONAL_AGENT_USER_AGENT } from "#lib/providers";
import type {
  CreateImageApiItem,
  CreateImageApiResponse,
  CreateImageRequestBody,
  CreateImageToolOptions,
  CreateImageToolResult,
} from "./create-image.types";
import { proxyRequest } from "./proxy-request";

const MAX_RESPONSE_CHARS = 20 * 1024 * 1024;
const MAX_IMAGE_BYTES = 15 * 1024 * 1024;
const MAX_ERROR_DETAIL_CHARS = 400;
const BASE64_PATTERN = /^[A-Za-z0-9+/]+={0,2}$/;
const DATA_URL_BASE64_PATTERN = /^data:([^;,]+)?(?:;[^;,]*)*;base64,([\s\S]*)$/i;
const IMAGES_GENERATIONS_PATH = "/images/generations";

/**
 * Creates the `createImage` tool bound to a configured OpenAI-compatible `/images/generations` endpoint.
 *
 * @param options - Endpoint credentials, model id, default size, and out-of-band attachment callback.
 * @returns An AI SDK tool that emits image bytes out-of-band and returns a compact summary.
 */
export function createImageTool(options: CreateImageToolOptions) {
  const { baseUrl, apiKey, model, defaultSize, onImageGenerated } = options;

  return tool({
    description:
      "Generate an image from a text prompt using the user's configured image generation endpoint " +
      "and attach it inline to your assistant message for preview and download. Use this when the " +
      "user asks you to create, draw, design, or generate an image. Returns only a compact summary " +
      "without raw image bytes.",
    inputSchema: z.object({
      prompt: z.string().describe("Detailed description of the image to generate"),
      size: z
        .string()
        .optional()
        .describe("Optional image dimensions, e.g. '1024x1024', '1536x1024', or '1024x1536'"),
      quality: z
        .string()
        .optional()
        .describe(
          "Optional generation quality supported by the model, e.g. 'standard', 'hd', 'low', 'medium', or 'high'",
        ),
    }),
    execute: async ({ prompt, size, quality }, { abortSignal }): Promise<CreateImageToolResult> => {
      if (abortSignal?.aborted) {
        return { error: "Image generation cancelled." };
      }

      const trimmedPrompt = prompt.trim();

      if (!trimmedPrompt) {
        return { error: "Prompt must not be empty." };
      }

      const trimmedBaseUrl = baseUrl.trim();
      const trimmedModel = model.trim();

      if (!trimmedBaseUrl || !trimmedModel) {
        return {
          error:
            "Image creation is not fully configured. Set the endpoint URL, API key, and model in Settings > Tool.",
        };
      }

      if (isCommandCode(trimmedBaseUrl)) {
        return {
          error:
            "Command Code endpoints do not support image generation (/images/generations). Configure a different provider and model in Settings > Tool.",
        };
      }

      const endpointUrl = buildImagesGenerationsUrl(trimmedBaseUrl);

      if (!endpointUrl) {
        return {
          error: "Image creation endpoint URL must be a valid http:// or https:// URL.",
        };
      }

      const requestBody: CreateImageRequestBody = {
        model: trimmedModel,
        prompt: trimmedPrompt,
        n: 1,
      };
      const effectiveSize = size?.trim() || defaultSize?.trim();

      if (effectiveSize) {
        requestBody.size = effectiveSize;
      }

      if (quality?.trim()) {
        requestBody.quality = quality.trim();
      }

      const itemResult = await requestGeneratedImage(
        endpointUrl,
        apiKey,
        trimmedModel,
        requestBody,
      );

      if ("error" in itemResult) {
        return { error: itemResult.error };
      }

      if (abortSignal?.aborted) {
        return { error: "Image generation cancelled." };
      }

      const resolved = await resolveImageData(itemResult.item, abortSignal);

      if ("error" in resolved) {
        return { error: resolved.error };
      }

      if (abortSignal?.aborted) {
        return { error: "Image generation cancelled." };
      }

      const attachmentId = `img-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      const filename = buildImageFilename(trimmedPrompt);
      const revisedPrompt = itemResult.item.revised_prompt?.trim() || undefined;

      onImageGenerated?.({
        id: attachmentId,
        name: filename,
        mimeType: resolved.mimeType,
        size: resolved.byteSize,
        dataUrl: `data:${resolved.mimeType};base64,${resolved.base64}`,
        revisedPrompt,
      });

      return {
        generated: true,
        prompt: trimmedPrompt,
        ...(revisedPrompt ? { revisedPrompt } : {}),
        mimeType: resolved.mimeType,
      };
    },
  });
}

/**
 * Posts the generation request and extracts the first returned image entry.
 *
 * @param endpointUrl - Normalized `/images/generations` URL.
 * @param apiKey - Optional bearer API key.
 * @param model - Configured image model id.
 * @param requestBody - JSON request payload.
 * @returns First API image entry, or an error object.
 */
async function requestGeneratedImage(
  endpointUrl: string,
  apiKey: string,
  model: string,
  requestBody: CreateImageRequestBody,
): Promise<{ item: CreateImageApiItem } | { error: string }> {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    Accept: "application/json",
    "User-Agent": PERSONAL_AGENT_USER_AGENT,
  };

  if (apiKey.trim()) {
    headers.Authorization = `Bearer ${apiKey.trim()}`;
  }

  let response: { status: number; body: string };

  try {
    response = await proxyRequest("POST", endpointUrl, headers, JSON.stringify(requestBody));
  } catch (error) {
    return { error: `Image generation request failed: ${toErrorMessage(error)}` };
  }

  if (response.body.length > MAX_RESPONSE_CHARS) {
    return { error: "Image generation response exceeded the maximum allowed size." };
  }

  if (response.status < 200 || response.status >= 300) {
    return { error: formatHttpError(response.status, response.body, model) };
  }

  const parsed = parseJsonObject<CreateImageApiResponse>(response.body);

  if (!parsed) {
    return { error: "Image generation endpoint returned invalid JSON." };
  }

  const apiError = extractApiError(parsed);

  if (apiError) {
    return { error: `Image generation failed: ${apiError}` };
  }

  const firstItem = Array.isArray(parsed.data) ? parsed.data[0] : undefined;

  if (!firstItem) {
    return { error: "Image generation endpoint returned no images." };
  }

  return { item: firstItem };
}

/**
 * Builds and validates the `/images/generations` URL without double-appending the path.
 *
 * @param baseUrl - Configured OpenAI-compatible base URL.
 * @returns Normalized endpoint URL, or `null` when invalid.
 */
function buildImagesGenerationsUrl(baseUrl: string): string | null {
  let parsed: URL;

  try {
    parsed = new URL(baseUrl);
  } catch {
    return null;
  }

  if ((parsed.protocol !== "http:" && parsed.protocol !== "https:") || !parsed.hostname) {
    return null;
  }

  const normalizedPath = parsed.pathname.replace(/\/+$/, "");

  if (!normalizedPath.endsWith(IMAGES_GENERATIONS_PATH)) {
    parsed.pathname = `${normalizedPath}${IMAGES_GENERATIONS_PATH}`;
  } else {
    parsed.pathname = normalizedPath;
  }

  return parsed.toString();
}

/**
 * Resolves base64 image data and MIME type from an API item containing `b64_json` or `url`.
 *
 * @param item - First entry from the provider's `data` array.
 * @param abortSignal - Optional abort signal for cancelling follow-up downloads.
 * @returns Decoded metadata and base64 payload, or an error object.
 */
async function resolveImageData(
  item: CreateImageApiItem,
  abortSignal?: AbortSignal,
): Promise<{ base64: string; mimeType: string; byteSize: number } | { error: string }> {
  if (typeof item.b64_json === "string" && item.b64_json.trim()) {
    return parseBase64Image(item.b64_json);
  }

  if (typeof item.url === "string" && item.url.trim()) {
    const trimmedUrl = item.url.trim();

    if (DATA_URL_BASE64_PATTERN.test(trimmedUrl)) {
      return parseBase64Image(trimmedUrl);
    }

    if (abortSignal?.aborted) {
      return { error: "Image generation cancelled." };
    }

    return fetchImageUrlViaProxy(trimmedUrl);
  }

  return { error: "Image generation response did not contain b64_json or url data." };
}

/**
 * Normalizes and validates a raw base64 string or `data:<mime>;base64,` payload.
 *
 * @param raw - Raw base64 string or base64 data URL.
 * @returns Validated base64 data, MIME type, and approximate byte size, or an error object.
 */
function parseBase64Image(
  raw: string,
): { base64: string; mimeType: string; byteSize: number } | { error: string } {
  const dataUrlMatch = DATA_URL_BASE64_PATTERN.exec(raw.trim());
  const declaredMime = dataUrlMatch?.[1]?.trim().toLowerCase();
  const payload = dataUrlMatch ? (dataUrlMatch[2] ?? "") : raw;
  const base64 = payload.replace(/\s+/g, "");

  if (!base64 || base64.length % 4 !== 0 || !BASE64_PATTERN.test(base64)) {
    return { error: "Image generation endpoint returned invalid base64 image data." };
  }

  const byteSize = estimateBase64Bytes(base64);

  if (byteSize > MAX_IMAGE_BYTES) {
    return { error: "Generated image exceeded the 15 MB size limit." };
  }

  try {
    atob(base64);
  } catch {
    return { error: "Image generation endpoint returned malformed base64 image data." };
  }

  const mimeType = declaredMime?.startsWith("image/") ? declaredMime : detectMimeFromBase64(base64);
  return { base64, mimeType, byteSize };
}

/**
 * Downloads a remote image URL through the Rust `proxy_bytes` command to avoid CORS.
 *
 * @param url - Image URL returned by the provider.
 * @returns Base64 image data, MIME type, and approximate byte size, or an error object.
 */
async function fetchImageUrlViaProxy(
  url: string,
): Promise<{ base64: string; mimeType: string; byteSize: number } | { error: string }> {
  let parsedUrl: URL;

  try {
    parsedUrl = new URL(url);
  } catch {
    return { error: "Image generation endpoint returned an invalid image URL." };
  }

  if ((parsedUrl.protocol !== "http:" && parsedUrl.protocol !== "https:") || !parsedUrl.hostname) {
    return { error: "Image generation endpoint returned a non-HTTP image URL." };
  }

  let rawResult: string;

  try {
    rawResult = await invoke<string>("proxy_bytes", {
      request: {
        method: "GET",
        url: parsedUrl.toString(),
        headers: { "User-Agent": PERSONAL_AGENT_USER_AGENT },
        body: null,
      },
    });
  } catch (error) {
    return { error: `Failed to download generated image: ${toErrorMessage(error)}` };
  }

  if (rawResult.length > MAX_RESPONSE_CHARS) {
    return { error: "Downloaded image exceeded the maximum allowed size." };
  }

  const parsed = parseJsonObject<{ data?: unknown; contentType?: unknown }>(rawResult);

  if (!parsed || typeof parsed.data !== "string" || !parsed.data) {
    return { error: "Failed to decode downloaded image payload." };
  }

  const validated = parseBase64Image(parsed.data);

  if ("error" in validated) {
    return { error: validated.error };
  }

  const headerMime =
    typeof parsed.contentType === "string"
      ? parsed.contentType.split(";")[0]?.trim().toLowerCase()
      : "";
  const mimeType = headerMime.startsWith("image/") ? headerMime : validated.mimeType;

  return { base64: validated.base64, mimeType, byteSize: validated.byteSize };
}

/**
 * Formats a non-2xx HTTP response into an actionable error message for the model.
 *
 * @param status - HTTP status code.
 * @param body - Raw response body.
 * @param model - Configured image model id.
 * @returns Human-readable error message.
 */
function formatHttpError(status: number, body: string, model: string): string {
  const parsed = parseJsonObject<CreateImageApiResponse>(body);
  const apiMessage = parsed ? extractApiError(parsed) : null;
  const detail = (apiMessage ?? body.trim()).slice(0, MAX_ERROR_DETAIL_CHARS);
  const suffix = detail ? `: ${detail}` : "";

  if (status === 400 || status === 404 || status === 405 || status === 501) {
    return `Image generation endpoint returned HTTP ${status}${suffix}. The configured provider or model (${model}) may not support /images/generations. Check Settings > Tool.`;
  }

  return `Image generation endpoint returned HTTP ${status}${suffix}.`;
}

/**
 * Extracts a provider error message from a parsed JSON response object.
 *
 * @param data - Parsed response payload.
 * @returns Error message string, or `null` when absent.
 */
function extractApiError(data: CreateImageApiResponse): string | null {
  if (typeof data.error === "string" && data.error.trim()) {
    return data.error.trim();
  }

  if (data.error && typeof data.error === "object" && typeof data.error.message === "string") {
    return data.error.message.trim() || null;
  }

  return null;
}

/**
 * Safely parses JSON text into an object value.
 *
 * @param raw - Raw JSON text.
 * @returns Parsed object, or `null` when invalid or non-object.
 */
function parseJsonObject<T extends object>(raw: string): T | null {
  try {
    const parsed = JSON.parse(raw) as unknown;

    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return null;
    }

    return parsed as T;
  } catch {
    return null;
  }
}

/**
 * Detects an image MIME type from common base64 magic-byte prefixes.
 *
 * @param base64 - Raw base64 string without data URL prefix.
 * @returns Detected MIME type, defaulting to `image/png`.
 */
function detectMimeFromBase64(base64: string): string {
  if (base64.startsWith("/9j/")) {
    return "image/jpeg";
  }

  if (base64.startsWith("R0lGOD")) {
    return "image/gif";
  }

  if (base64.startsWith("UklGR")) {
    return "image/webp";
  }

  return "image/png";
}

/**
 * Estimates decoded byte length from a base64 string.
 *
 * @param base64 - Base64-encoded string.
 * @returns Approximate decoded byte size.
 */
function estimateBase64Bytes(base64: string): number {
  const padding = base64.endsWith("==") ? 2 : base64.endsWith("=") ? 1 : 0;
  return Math.max(0, Math.floor((base64.length * 3) / 4) - padding);
}

/**
 * Builds a short sanitized base filename derived from the image prompt.
 *
 * @param prompt - Prompt sent for image generation.
 * @returns Sanitized filename stem.
 */
function buildImageFilename(prompt: string): string {
  const slug = sanitizeFilename(prompt.toLowerCase().replace(/\s+/g, "-")).slice(0, 48);
  return slug && slug !== "untitled" ? slug : `generated-image-${Date.now()}`;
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
