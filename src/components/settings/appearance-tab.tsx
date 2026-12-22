"use client";

import {
  AlignCenterIcon,
  MonitorIcon,
  MoonIcon,
  StretchHorizontalIcon,
  SunIcon,
} from "lucide-react";
import { useChatWidth } from "#components/chat-width-provider";
import { useTheme } from "#components/theme-provider";
import { Button } from "#components/ui/button";
import { COLOR_THEMES, isDarkOnlyColorTheme } from "#lib/themes";
import { cn } from "#lib/utils";
import type { ChatWidthOption, ModeOption } from "./appearance-tab.types";

const MODE_OPTIONS: ModeOption[] = [
  { value: "light", label: "Light", icon: SunIcon },
  { value: "dark", label: "Dark", icon: MoonIcon },
  { value: "system", label: "System", icon: MonitorIcon },
];

const CHAT_WIDTH_OPTIONS: ChatWidthOption[] = [
  { value: false, label: "Fluid", icon: StretchHorizontalIcon },
  { value: true, label: "Fixed", icon: AlignCenterIcon },
];

/**
 * Settings tab for configuring mode, color theme, and chat width.
 */
export function AppearanceTab() {
  const { theme, setTheme, colorTheme, setColorTheme } = useTheme();
  const { fixedWidth, setFixedWidth } = useChatWidth();
  const isDarkOnly = isDarkOnlyColorTheme(colorTheme);

  return (
    <div className="space-y-6">
      <div className="space-y-4">
        <div>
          <h3 className="text-base font-medium">Mode</h3>
          <p className="text-sm text-muted-foreground">
            {isDarkOnly
              ? "Light and System modes apply to the Default color theme."
              : "Choose the light or dark appearance for the interface."}
          </p>
        </div>

        <div className="grid grid-cols-3 gap-3">
          {MODE_OPTIONS.map(({ value, label, icon: Icon }) => {
            const isActive = isDarkOnly ? value === "dark" : theme === value;
            const isDisabled = isDarkOnly && value !== "dark";

            return (
              <Button
                key={value}
                type="button"
                variant="outline"
                disabled={isDisabled}
                className={cn(
                  "flex h-auto flex-col items-center justify-center gap-2 py-4 transition-colors",
                  isActive && "border-primary bg-primary/5 ring-1 ring-primary",
                )}
                onClick={() => setTheme(value)}
                aria-pressed={isActive}
              >
                <Icon className={cn("size-5", isActive && "text-primary")} />
                <span className="text-sm font-medium">{label}</span>
              </Button>
            );
          })}
        </div>
      </div>

      <div className="space-y-4">
        <div>
          <h3 className="text-base font-medium">Color theme</h3>
          <p className="text-sm text-muted-foreground">
            Choose a palette. Rex-inspired themes are dark only.
          </p>
        </div>

        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4">
          {COLOR_THEMES.map((option) => {
            const isSelected = colorTheme === option.id;

            return (
              <Button
                key={option.id}
                type="button"
                variant="outline"
                className={cn(
                  "flex h-auto flex-col items-start gap-2.5 p-3 text-left transition-colors",
                  isSelected && "border-primary bg-primary/5 ring-1 ring-primary",
                )}
                onClick={() => setColorTheme(option.id)}
                aria-pressed={isSelected}
              >
                <span
                  className="flex h-8 w-full overflow-hidden rounded-md border border-border/60"
                  aria-hidden="true"
                >
                  <span
                    className="w-1/4 shrink-0"
                    style={{ backgroundColor: option.preview.sidebar }}
                  />
                  <span
                    className="flex flex-1 items-center justify-end px-2"
                    style={{ backgroundColor: option.preview.background }}
                  >
                    <span
                      className="size-3 rounded-full"
                      style={{ backgroundColor: option.preview.accent }}
                    />
                  </span>
                </span>
                <span className="text-sm font-medium leading-none">{option.label}</span>
              </Button>
            );
          })}
        </div>
      </div>

      <div className="space-y-4">
        <div>
          <h3 className="text-base font-medium">Chat width</h3>
          <p className="text-sm text-muted-foreground">
            Fluid fills the available width. Fixed centers the conversation in a narrower column.
          </p>
        </div>

        <div className="grid grid-cols-2 gap-3">
          {CHAT_WIDTH_OPTIONS.map(({ value, label, icon: Icon }) => (
            <Button
              key={label}
              type="button"
              variant="outline"
              className={cn(
                "flex h-auto flex-col items-center justify-center gap-2 py-4 transition-colors",
                fixedWidth === value && "border-primary bg-primary/5 ring-1 ring-primary",
              )}
              onClick={() => setFixedWidth(value)}
              aria-pressed={fixedWidth === value}
            >
              <Icon className={cn("size-5", fixedWidth === value && "text-primary")} />
              <span className="text-sm font-medium">{label}</span>
            </Button>
          ))}
        </div>
      </div>
    </div>
  );
}
