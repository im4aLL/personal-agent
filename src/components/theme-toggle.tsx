"use client";

import { Monitor, Moon, Sun } from "lucide-react";
import { Button } from "#components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "#components/ui/dropdown-menu";
import { DEFAULT_COLOR_THEME, isDarkOnlyColorTheme } from "#lib/themes";
import { useTheme } from "./theme-provider";
import type { Theme } from "./theme-provider.types";

/**
 * Sidebar dropdown to switch between light, dark, and system modes.
 */
export function ThemeToggle() {
  const { colorTheme, setColorTheme, setTheme } = useTheme();

  /**
   * Switches mode and resets dark-only color themes to Default for Light/System.
   */
  const handleSelectMode = (mode: Theme) => {
    if (mode !== "dark" && isDarkOnlyColorTheme(colorTheme)) {
      setColorTheme(DEFAULT_COLOR_THEME);
    }
    setTheme(mode);
  };

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="icon-sm" className="relative" aria-label="Toggle theme">
          <Sun className="size-4 rotate-0 scale-100 transition-all dark:-rotate-90 dark:scale-0" />
          <Moon className="absolute size-4 rotate-90 scale-0 transition-all dark:rotate-0 dark:scale-100" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuItem onClick={() => handleSelectMode("light")}>
          <Sun className="size-4" />
          <span>Light</span>
        </DropdownMenuItem>
        <DropdownMenuItem onClick={() => handleSelectMode("dark")}>
          <Moon className="size-4" />
          <span>Dark</span>
        </DropdownMenuItem>
        <DropdownMenuItem onClick={() => handleSelectMode("system")}>
          <Monitor className="size-4" />
          <span>System</span>
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
