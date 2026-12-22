import type { GeneratedImagePayload } from "./create-image.types";

/** Configuration and callback required to construct the `createSvg` tool. */
export type CreateSvgToolOptions = {
  /** Called with the sanitized SVG payload so the UI can attach it outside LLM context. */
  onImageGenerated?: (image: GeneratedImagePayload) => void;
};

/** Compact tool result returned to the LLM without raw SVG markup or base64 bytes. */
export type CreateSvgToolResult =
  | {
      /** Indicates the SVG was sanitized and attached to the assistant message. */
      generated: true;
      /** Optional title supplied by the model. */
      title?: string;
      /** MIME type of the generated SVG attachment. */
      mimeType: "image/svg+xml";
      /** UTF-8 byte length of the sanitized SVG markup. */
      bytes: number;
    }
  | {
      /** Actionable error message when SVG generation or validation failed. */
      error: string;
    };
