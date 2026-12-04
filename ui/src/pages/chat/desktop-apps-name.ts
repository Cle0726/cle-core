/**
 * K6-15a: pure helpers ported verbatim from `laolao-desktop-apps.js` (the
 * desktop-app install/uninstall/update card). Kept free of DOM, gateway and
 * window globals; the matching runtime controller injects all I/O.
 */
export const DESKTOP_APP_ICON_COLORS = [
  "#F26BA8",
  "#8E7CF0",
  "#4FB3E8",
  "#F2A65A",
  "#5BC79A",
  "#E8697A",
] as const;

export interface DesktopAppArtifact {
  title?: unknown;
}

export interface DesktopAppRecord {
  name?: unknown;
  version?: number;
  latest?: number;
  network?: readonly string[];
  files?: boolean;
}

export interface PermissionSelection {
  network: string[];
  files: boolean;
}

/** Mirrors `appName(item)` from the injection. */
export function appNameForArtifact(item: DesktopAppArtifact): string {
  return (
    String(item.title || "作品")
      .replace(/\.(html?)$/i, "")
      .trim() || "作品"
  );
}

/** Mirrors the hash in `drawIcon(name)`: same name always gets the same color. */
export function iconColorForName(name: string): string {
  let hash = 0;
  for (const ch of name) {
    hash = (hash * 31 + (ch.codePointAt(0) ?? 0)) >>> 0;
  }
  return DESKTOP_APP_ICON_COLORS[hash % DESKTOP_APP_ICON_COLORS.length];
}

/** First code point, uppercased for latin, star when empty (as in `drawIcon`). */
export function iconGlyphForName(name: string): string {
  return [...name][0]?.toUpperCase() || "★";
}

/**
 * Mirrors the closure returned by `permissionRows(box, needs)`:
 * the `__files__` marker means the file checkbox, never a network origin.
 */
export function selectPermissions(
  checked: ReadonlyArray<readonly [label: string, value: string]>,
): PermissionSelection {
  return {
    network: checked.filter(([, value]) => value !== "__files__").map(([, value]) => value),
    files: checked.some(([, value]) => value === "__files__"),
  };
}

/** Mirrors the `note` expression in `paintList`. */
export function appRowNote(app: DesktopAppRecord): string {
  const latest = Number(app.latest ?? 0);
  const version = Number(app.version ?? 0);
  if (latest > version) {
    return `作品有新版本（第 ${latest} 版），装的是第 ${version} 版`;
  }
  const reach = app.network?.length ? `可以联网（${app.network.length} 个地址）` : "不联网";
  return `第 ${version} 版 · ${reach}${app.files ? " · 能读文件" : ""}`;
}
