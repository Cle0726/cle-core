// Pure filename sanitizer for Metre session exports. No DOM, no I/O.
//
// Strips characters that are illegal (or merely awkward) across Windows,
// macOS and Linux filesystems, collapses whitespace, and guarantees a
// non-empty base name -- so a session title containing slashes, control
// characters, or nothing at all still produces a safe, saveable filename.
// Lesson carried forward from #151: never let an illegal character reach
// a save-file dialog or `fs.writeFile` path segment.

import { redactSensitiveText } from "./redact.js";

// oxlint-disable-next-line no-control-regex -- rejecting control characters in a filename is intentional
const ILLEGAL_FILENAME_CHARS = /[\\/:*?"<>|\u0000-\u001f]/g;
// Windows resolves device names before the first extension, including superscript digits.
const WINDOWS_DEVICE = /^(?:con|prn|aux|nul|(?:com|lpt)[1-9¹²³]) *(?:\.|$)/i;
const MAX_BASENAME_LENGTH = 80;
const FALLBACK_BASENAME = "session";

function truncateBasename(name: string): string {
  if (name.length <= MAX_BASENAME_LENGTH) {
    return name;
  }
  // The limit counts UTF-16 units, but never split a user-visible character.
  const graphemes = new Intl.Segmenter(undefined, { granularity: "grapheme" }).segment(name);
  for (const { index, segment } of graphemes) {
    if (index + segment.length > MAX_BASENAME_LENGTH) {
      return name.slice(0, index).trimEnd();
    }
  }
  return name;
}

/**
 * Produces a safe `<name>.<extension>` filename from a possibly-unsafe raw
 * title. Illegal characters become spaces, runs of whitespace collapse to
 * one, leading/trailing whitespace is trimmed, and an empty or
 * all-illegal input falls back to "session". The extension is normalized
 * to have no leading dot before being appended.
 */
export function sanitizeExportFilename(rawName: string, extension: string): string {
  // Remove directional overrides before redaction and device-name checks.
  const cleaned = redactSensitiveText(rawName.replace(/\p{Bidi_Control}/gu, ""))
    .replace(ILLEGAL_FILENAME_CHARS, " ")
    .replace(/\s+/g, " ")
    .trim();
  const base = cleaned.length > 0 ? cleaned : FALLBACK_BASENAME;
  const truncated = truncateBasename(base);
  const safeBase = truncated && !WINDOWS_DEVICE.test(truncated) ? truncated : FALLBACK_BASENAME;
  const ext = extension.replace(/^\.+/, "");
  return `${safeBase}.${ext}`;
}
