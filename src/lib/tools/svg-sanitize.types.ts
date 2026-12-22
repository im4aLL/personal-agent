/** Optional dimension overrides applied to the sanitized root `<svg>` element. */
export type SanitizeSvgOptions = {
  /** Optional explicit width in pixels. */
  width?: number;
  /** Optional explicit height in pixels. */
  height?: number;
};

/** Result of validating and sanitizing raw SVG markup. */
export type SanitizeSvgResult =
  | {
      /** Serialized, sanitized SVG markup. */
      svg: string;
      /** UTF-8 byte length of the sanitized SVG markup. */
      bytes: number;
    }
  | {
      /** Actionable validation or sanitization error message. */
      error: string;
    };
