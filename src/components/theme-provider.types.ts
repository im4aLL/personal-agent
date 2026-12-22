import type { ColorThemeId } from "#lib/themes.types";

/**
 * User-selected appearance mode for the default color theme.
 */
export type Theme = "light" | "dark" | "system";

/**
 * Concrete light or dark mode applied to the document and toasts.
 */
export type ResolvedMode = "light" | "dark";

/**
 * Context value exposed by `ThemeProvider`.
 */
export type ThemeProviderState = {
  theme: Theme;
  setTheme: (theme: Theme) => void;
  colorTheme: ColorThemeId;
  setColorTheme: (colorTheme: ColorThemeId) => void;
  effectiveMode: ResolvedMode;
};

/**
 * Props accepted by `ThemeProvider`.
 */
export interface ThemeProviderProps {
  children: React.ReactNode;
  defaultTheme?: Theme;
  storageKey?: string;
}
