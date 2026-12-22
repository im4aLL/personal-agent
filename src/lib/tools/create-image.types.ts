/** Generated image payload emitted out-of-band to the active assistant message. */
export type GeneratedImagePayload = {
  /** Stable attachment id. */
  id: string;
  /** Suggested file name without directory separators. */
  name: string;
  /** MIME type of the generated image (for example `image/png`). */
  mimeType: string;
  /** Approximate decoded byte size of the image. */
  size: number;
  /** Data URL suitable for inline preview and download. */
  dataUrl: string;
  /** Provider-revised prompt text, when present. */
  revisedPrompt?: string;
};

/** Configuration and callback required to construct the `createImage` tool. */
export type CreateImageToolOptions = {
  /** OpenAI-compatible API base URL (for example `https://api.openai.com/v1`). */
  baseUrl: string;
  /** Bearer API key for the image generation endpoint. */
  apiKey: string;
  /** Model identifier supporting `/images/generations`. */
  model: string;
  /** Optional default image size (for example `1024x1024`). */
  defaultSize?: string;
  /** Called with the generated image so the UI can attach it outside LLM context. */
  onImageGenerated?: (image: GeneratedImagePayload) => void;
};

/** JSON request body sent to `/images/generations`. */
export type CreateImageRequestBody = {
  /** Image model identifier. */
  model: string;
  /** Text description of the image to generate. */
  prompt: string;
  /** Optional image dimensions requested from the provider. */
  size?: string;
  /** Optional generation quality requested from the provider. */
  quality?: string;
  /** Number of images to generate per call. */
  n: number;
};

/** Single image item returned by an OpenAI-compatible `/images/generations` response. */
export type CreateImageApiItem = {
  /** Base64-encoded image bytes, when returned inline. */
  b64_json?: string;
  /** Remote image URL, when returned by reference. */
  url?: string;
  /** Provider-revised prompt text, when returned. */
  revised_prompt?: string;
};

/** Subset of an OpenAI-compatible `/images/generations` JSON response. */
export type CreateImageApiResponse = {
  /** Generated image entries. */
  data?: CreateImageApiItem[];
  /** Error message or object returned by the provider. */
  error?: string | { message?: string };
};

/** Compact tool result returned to the LLM without raw image bytes. */
export type CreateImageToolResult =
  | {
      /** Indicates the image was generated and attached to the assistant message. */
      generated: true;
      /** Original prompt requested by the model. */
      prompt: string;
      /** Provider-revised prompt text, when returned. */
      revisedPrompt?: string;
      /** MIME type of the generated image. */
      mimeType: string;
    }
  | {
      /** Actionable error message when image generation failed. */
      error: string;
    };
