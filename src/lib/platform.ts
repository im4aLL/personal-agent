import { isTauri } from "@tauri-apps/api/core";

/** Returns true when running on macOS. */
export function isMacOS(): boolean {
  if (typeof navigator === "undefined") {
    return false;
  }

  return /Mac|Macintosh|MacIntel|MacPPC|Mac68K/i.test(navigator.userAgent);
}

/** Returns true when running inside the Tauri desktop shell on macOS with an overlay titlebar. */
export function hasMacOSOverlayTitlebar(): boolean {
  return isTauri() && isMacOS();
}
