"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useState,
} from "react";
import { loadColorTheme, saveColorTheme } from "#lib/config";
import { isDarkOnlyColorTheme } from "#lib/themes";
import type { ColorThemeId } from "#lib/themes.types";
import type {
  ResolvedMode,
  Theme,
  ThemeProviderProps,
  ThemeProviderState,
} from "./theme-provider.types";

const ThemeProviderContext = createContext<ThemeProviderState | undefined>(undefined);

const DEFAULT_STORAGE_KEY = "personal-agent-theme";

/**
 * Returns the OS preferred color scheme.
 */
function getSystemTheme(): ResolvedMode {
  if (typeof window === "undefined") {
    return "light";
  }
  return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

/**
 * Applies mode classes and `data-theme` attribute to the document root.
 */
function applyTheme(theme: Theme, colorTheme: ColorThemeId, systemMode: ResolvedMode) {
  const root = document.documentElement;
  root.classList.remove("light", "dark", "system");

  if (isDarkOnlyColorTheme(colorTheme)) {
    root.setAttribute("data-theme", colorTheme);
    root.classList.add("dark");
    return;
  }

  root.removeAttribute("data-theme");
  root.classList.add(theme);

  if (theme === "system") {
    root.classList.add(systemMode);
  }
}

/**
 * Provides mode and color theme state synchronized with localStorage and the DOM.
 */
export function ThemeProvider({
  children,
  defaultTheme = "system",
  storageKey = DEFAULT_STORAGE_KEY,
}: ThemeProviderProps) {
  const [theme, setThemeState] = useState<Theme>(() => {
    if (typeof window === "undefined") {
      return defaultTheme;
    }

    try {
      const stored = window.localStorage.getItem(storageKey) as Theme | null;
      return stored === "light" || stored === "dark" || stored === "system" ? stored : defaultTheme;
    } catch {
      return defaultTheme;
    }
  });

  const [colorTheme, setColorThemeState] = useState<ColorThemeId>(() => loadColorTheme());
  const [systemMode, setSystemMode] = useState<ResolvedMode>(() => getSystemTheme());

  useEffect(() => {
    const media = window.matchMedia("(prefers-color-scheme: dark)");
    const syncSystemMode = () => setSystemMode(media.matches ? "dark" : "light");
    syncSystemMode();

    media.addEventListener("change", syncSystemMode);
    return () => media.removeEventListener("change", syncSystemMode);
  }, []);

  useLayoutEffect(() => {
    applyTheme(theme, colorTheme, systemMode);
  }, [theme, colorTheme, systemMode]);

  const setTheme = useCallback(
    (value: Theme) => {
      try {
        window.localStorage.setItem(storageKey, value);
      } catch {
        // Ignore storage errors (e.g. private mode).
      }
      setThemeState(value);
    },
    [storageKey],
  );

  const setColorTheme = useCallback((value: ColorThemeId) => {
    saveColorTheme(value);
    setColorThemeState(value);
  }, []);

  const effectiveMode: ResolvedMode = isDarkOnlyColorTheme(colorTheme)
    ? "dark"
    : theme === "system"
      ? systemMode
      : theme;

  return (
    <ThemeProviderContext.Provider
      value={{ theme, setTheme, colorTheme, setColorTheme, effectiveMode }}
    >
      {children}
    </ThemeProviderContext.Provider>
  );
}

/**
 * Returns the active theme context value.
 */
export function useTheme() {
  const context = useContext(ThemeProviderContext);
  if (context === undefined) {
    throw new Error("useTheme must be used within a ThemeProvider");
  }
  return context;
}
