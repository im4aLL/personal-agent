import type { Theme } from "#components/theme-provider.types";

/**
 * Option metadata for the appearance mode selector.
 */
export type ModeOption = {
  value: Theme;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
};

/**
 * Option metadata for the chat width selector.
 */
export type ChatWidthOption = {
  value: boolean;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
};
