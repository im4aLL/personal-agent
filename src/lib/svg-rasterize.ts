import { dataUrlToBytes } from "./download";

const DEFAULT_RASTER_SIZE = 512;
const MAX_RASTER_DIMENSION = 4096;

/**
 * Rasterizes a sanitized SVG data URL into PNG bytes via `Image` and `<canvas>`.
 *
 * @param svgDataUrl - Base64 or URI-encoded `image/svg+xml` data URL.
 * @returns PNG binary bytes ready to save.
 */
export async function rasterizeSvgDataUrlToPng(svgDataUrl: string): Promise<Uint8Array> {
  if (!svgDataUrl.startsWith("data:image/svg+xml")) {
    throw new Error("Attachment is not an SVG data URL.");
  }

  const decoded = dataUrlToBytes(svgDataUrl);

  if (!decoded) {
    throw new Error("Failed to decode SVG data URL.");
  }

  const svgText = new TextDecoder().decode(decoded.bytes);
  const { width, height } = resolveSvgDimensions(svgText);
  const image = await loadImage(svgDataUrl);

  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;

  const context = canvas.getContext("2d");

  if (!context) {
    throw new Error("Could not initialize 2D canvas context.");
  }

  context.drawImage(image, 0, 0, width, height);

  const blob = await new Promise<Blob | null>((resolve) => {
    canvas.toBlob(resolve, "image/png");
  });

  if (!blob) {
    throw new Error("Failed to encode rasterized PNG.");
  }

  return new Uint8Array(await blob.arrayBuffer());
}

/**
 * Determines bounded pixel dimensions from explicit SVG `width`/`height` or `viewBox`.
 *
 * @param svgText - Decoded SVG markup string.
 * @returns Clamped integer target width and height.
 */
function resolveSvgDimensions(svgText: string): { width: number; height: number } {
  let rawWidth: number | null = null;
  let rawHeight: number | null = null;
  let viewBoxWidth: number | null = null;
  let viewBoxHeight: number | null = null;

  if (typeof DOMParser !== "undefined") {
    const doc = new DOMParser().parseFromString(svgText, "image/svg+xml");
    const root = doc.documentElement;

    if (root && root.localName.toLowerCase() === "svg") {
      rawWidth = parsePixelAttribute(root.getAttribute("width"));
      rawHeight = parsePixelAttribute(root.getAttribute("height"));

      const viewBox = root.getAttribute("viewBox");

      if (viewBox) {
        const parts = viewBox
          .trim()
          .split(/[\s,]+/)
          .map(Number);

        if (parts.length === 4 && parts.every(Number.isFinite) && parts[2] > 0 && parts[3] > 0) {
          viewBoxWidth = parts[2];
          viewBoxHeight = parts[3];
        }
      }
    }
  }

  let width = DEFAULT_RASTER_SIZE;
  let height = DEFAULT_RASTER_SIZE;

  if (rawWidth && rawHeight) {
    width = rawWidth;
    height = rawHeight;
  } else if (rawWidth && viewBoxWidth && viewBoxHeight) {
    width = rawWidth;
    height = rawWidth * (viewBoxHeight / viewBoxWidth);
  } else if (rawHeight && viewBoxWidth && viewBoxHeight) {
    height = rawHeight;
    width = rawHeight * (viewBoxWidth / viewBoxHeight);
  } else if (viewBoxWidth && viewBoxHeight) {
    width = viewBoxWidth;
    height = viewBoxHeight;
  } else if (rawWidth) {
    width = rawWidth;
    height = rawWidth;
  } else if (rawHeight) {
    width = rawHeight;
    height = rawHeight;
  }

  return capDimensions(width, height);
}

/**
 * Parses a numeric SVG length attribute, ignoring percentage values.
 *
 * @param value - Raw attribute value.
 * @returns Positive numeric size, or `null` when missing or relative.
 */
function parsePixelAttribute(value: string | null): number | null {
  if (!value) {
    return null;
  }

  const trimmed = value.trim();

  if (!trimmed || trimmed.endsWith("%")) {
    return null;
  }

  const parsed = Number.parseFloat(trimmed);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
}

/**
 * Caps dimensions so neither side exceeds `MAX_RASTER_DIMENSION` while preserving aspect ratio.
 *
 * @param width - Desired width in pixels.
 * @param height - Desired height in pixels.
 * @returns Clamped positive integer dimensions.
 */
function capDimensions(width: number, height: number): { width: number; height: number } {
  const maxSide = Math.max(width, height);
  const scale = maxSide > MAX_RASTER_DIMENSION ? MAX_RASTER_DIMENSION / maxSide : 1;

  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  };
}

/**
 * Loads an image element from a data URL.
 *
 * @param src - Data URL to load.
 * @returns Resolved `HTMLImageElement`.
 */
function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();

    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error("Browser failed to render the SVG image."));
    image.src = src;
  });
}
