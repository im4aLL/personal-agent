/**
 * Identifier for a selectable color theme palette.
 */
export type ColorThemeId =
  | "default"
  | "merino-dark"
  | "cobalt-foundry"
  | "misty-forest"
  | "charcoal-atelier"
  | "velvet-dusk"
  | "petrol-lagoon"
  | "ember-hollow"
  | "nocturne-rose"
  | "static-noir";

/**
 * Preview swatch colors rendered in the theme picker.
 */
export interface ColorThemePreview {
  background: string;
  sidebar: string;
  accent: string;
}

/**
 * Metadata describing a selectable color theme option.
 */
export interface ColorThemeOption {
  id: ColorThemeId;
  label: string;
  darkOnly: boolean;
  preview: ColorThemePreview;
}
