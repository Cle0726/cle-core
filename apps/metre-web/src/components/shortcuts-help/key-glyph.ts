// Platform-specific modifier-key glyph formatting for the shortcuts cheat
// sheet (K8-3-FRONTEND-DESIGN.md §3.4, rows 7-8). The cheat-sheet data itself
// (../search/shortcut-cheat-sheet.ts) stores platform-neutral tokens such as
// "Ctrl/Cmd"; this module turns those into the glyphs a given platform
// actually shows (macOS ⌘/⌥/⌃ vs Windows/Linux Ctrl/Alt). Pure string
// mapping only -- no DOM, no navigator access (callers pass in a platform or
// user-agent string), no third-party brand names.

export type ShortcutPlatform = "mac" | "other";

const MAC_GLYPHS: Readonly<Record<string, string>> = {
  "Ctrl/Cmd": "⌘",
  "Ctrl": "⌃",
  "Alt": "⌥",
  "Shift": "⇧",
};

const OTHER_LABELS: Readonly<Record<string, string>> = {
  "Ctrl/Cmd": "Ctrl",
};

/** Detects which modifier-glyph set to use from a platform or user-agent string. */
export function detectShortcutPlatform(platformOrUserAgent: string): ShortcutPlatform {
  // The sheet prefers navigator.platform. On iOS that can be a bare device
  // name, without the "like Mac OS X" found in the corresponding user agent.
  const appleMobile = /^(?:iPad|iPhone|iPod)$/i.test(platformOrUserAgent);
  return appleMobile || /mac/i.test(platformOrUserAgent) ? "mac" : "other";
}

/** Maps one raw key token (e.g. "Ctrl/Cmd") to its platform-specific label. Tokens with no mapping (plain letters, "Enter", "Esc", "1..9", etc.) pass through unchanged. */
export function formatShortcutKey(token: string, platform: ShortcutPlatform): string {
  if (platform === "mac") {
    return MAC_GLYPHS[token] ?? token;
  }
  return OTHER_LABELS[token] ?? token;
}

/** Maps a full key combination (e.g. ["Ctrl/Cmd", "K"]) to its platform-specific labels, preserving order. */
export function formatShortcutKeys(
  keys: readonly string[],
  platform: ShortcutPlatform,
): readonly string[] {
  return keys.map((key) => formatShortcutKey(key, platform));
}
