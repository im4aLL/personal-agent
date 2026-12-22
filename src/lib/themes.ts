import type { ColorThemeId, ColorThemeOption } from "./themes.types";

export const DEFAULT_COLOR_THEME: ColorThemeId = "default";

// Keep the pre-paint dark theme allowlist in index.html in sync when adding or renaming themes.
export const COLOR_THEMES: readonly ColorThemeOption[] = [
  {
    id: "default",
    label: "Default",
    darkOnly: false,
    preview: {
      background: "#ffffff",
      sidebar: "#171717",
      accent: "#737373",
    },
  },
  {
    id: "merino-dark",
    label: "Merino Dark",
    darkOnly: true,
    preview: {
      background: "#0c0e11",
      sidebar: "#111419",
      accent: "#3485fa",
    },
  },
  {
    id: "cobalt-foundry",
    label: "Cobalt Foundry",
    darkOnly: true,
    preview: {
      background: "#10151c",
      sidebar: "#151c26",
      accent: "#4fa8ff",
    },
  },
  {
    id: "misty-forest",
    label: "Misty Forest",
    darkOnly: true,
    preview: {
      background: "#131a16",
      sidebar: "#18211c",
      accent: "#9dc2a0",
    },
  },
  {
    id: "charcoal-atelier",
    label: "Charcoal Atelier",
    darkOnly: true,
    preview: {
      background: "#161616",
      sidebar: "#1d1c1b",
      accent: "#e66543",
    },
  },
  {
    id: "velvet-dusk",
    label: "Velvet Dusk",
    darkOnly: true,
    preview: {
      background: "#171122",
      sidebar: "#1d162b",
      accent: "#c9a1f0",
    },
  },
  {
    id: "petrol-lagoon",
    label: "Petrol Lagoon",
    darkOnly: true,
    preview: {
      background: "#0c1618",
      sidebar: "#111e21",
      accent: "#35d0c0",
    },
  },
  {
    id: "ember-hollow",
    label: "Ember Hollow",
    darkOnly: true,
    preview: {
      background: "#171210",
      sidebar: "#1f1815",
      accent: "#f0955c",
    },
  },
  {
    id: "nocturne-rose",
    label: "Nocturne Rose",
    darkOnly: true,
    preview: {
      background: "#191216",
      sidebar: "#21171d",
      accent: "#f27fa5",
    },
  },
  {
    id: "static-noir",
    label: "Static Noir",
    darkOnly: true,
    preview: {
      background: "#0a0a0a",
      sidebar: "#121212",
      accent: "#ff3b30",
    },
  },
];

const COLOR_THEME_IDS: ReadonlySet<string> = new Set(COLOR_THEMES.map((theme) => theme.id));
const DARK_ONLY_COLOR_THEME_IDS: ReadonlySet<ColorThemeId> = new Set(
  COLOR_THEMES.filter((theme) => theme.darkOnly).map((theme) => theme.id),
);

/**
 * Checks whether an unknown value is a valid color theme id.
 *
 * @param value - Candidate value to validate.
 * @returns `true` when the value matches a registered color theme id.
 */
export function isColorThemeId(value: unknown): value is ColorThemeId {
  return typeof value === "string" && COLOR_THEME_IDS.has(value);
}

/**
 * Checks whether a color theme forces dark mode.
 *
 * @param id - Registered color theme id.
 * @returns `true` when the theme is dark-only.
 */
export function isDarkOnlyColorTheme(id: ColorThemeId): boolean {
  return DARK_ONLY_COLOR_THEME_IDS.has(id);
}
