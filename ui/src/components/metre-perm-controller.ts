// Thin controller: wires the merged pure Metre perm helpers into the native
// exec-approval dialog (zh-CN localization only). metre-lock (unlock dialog)
// is NOT wired here; that part still relies on the legacy injection.
import { metaFieldAlias, parseExpirySubtitle } from "../lib/metre-perm/index.ts";

type ModeRoot = { getAttribute(name: string): string | null } | null;
const MODE_ATTRIBUTE = "data-laolao-mode";

/** Metre mode flag, as the legacy injection read it (documentElement[data-laolao-mode=metre]). */
export function isMetreMode(root?: { getAttribute(name: string): string | null } | null): boolean {
  const el =
    root === undefined ? (typeof document === "undefined" ? null : document.documentElement) : root;
  return el?.getAttribute(MODE_ATTRIBUTE) === "metre";
}

/** Re-skin only under zh-CN AND Metre; classic UI keeps native text. */
export function isMetreZhLocale(
  locale: string,
  root?: { getAttribute(name: string): string | null } | null,
): boolean {
  return locale === "zh-CN" && isMetreMode(root);
}

/**
 * Expiry subtitle for the approval dialog. `raw` is the text the native
 * component already built (e.g. "5m 后过期"); under zh-CN it is rewritten to
 * the legacy injection's wording ("5 分钟后过期"). Unrecognized text and other
 * locales are returned unchanged.
 */
export function localizeExpirySubtitle(raw: string, locale: string, root?: ModeRoot): string {
  if (!isMetreZhLocale(locale, root)) {
    return raw;
  }
  return parseExpirySubtitle(raw) || raw;
}

/** Detail-row label under zh-CN ("CWD" -> "工作目录"); unchanged otherwise. */
export function localizeMetaLabel(label: string, locale: string, root?: ModeRoot): string {
  if (!isMetreZhLocale(locale, root)) {
    return label;
  }
  // The current zh-CN dictionary supplies "文件夹" instead of the older
  // untranslated CWD label. The Metre approval card still calls it 工作目录.
  return metaFieldAlias("key", label === "文件夹" ? "CWD" : label) || label;
}

/** Detail-row value under zh-CN, keyed by the row's rendered label text. */
export function localizeMetaValue(
  rowLabel: string,
  value: string,
  locale: string,
  root?: ModeRoot,
): string {
  if (!isMetreZhLocale(locale, root)) {
    return value;
  }
  return metaFieldAlias(rowLabel, value) || value;
}
