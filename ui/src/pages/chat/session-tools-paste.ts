// Pure Pinkie long-paste-to-attachment helpers (K6-26, laolao-session-tools.js
// "C1 long paste"). Ported 1:1 from the injection: deciding whether pasted
// text should become an attachment chip instead of inline text, and naming
// that attachment. No DOM, no clipboard access, no window globals -- the
// caller supplies the pasted text and wires the paste-event listener itself.

/** Character threshold above which pasted text becomes an attachment (ported constant). */
export const PASTE_CHAR_THRESHOLD = 2000;

/** Line-count threshold above which pasted text becomes an attachment (ported constant). */
export const PASTE_LINE_THRESHOLD = 40;

const PASTE_NAME_PREFIX = "粘贴的文字 · ";

/** Splits into Unicode code points (not UTF-16 code units), matching the original's `[...text]`. */
function codePoints(text: string): string[] {
  return [...String(text || "")];
}

/** True once pasted text is long enough (by code points or line count) to become an attachment. */
export function isLongPaste(text: string): boolean {
  return (
    codePoints(text).length > PASTE_CHAR_THRESHOLD ||
    String(text || "").split("\n").length > PASTE_LINE_THRESHOLD
  );
}

/** Builds the attachment's display file name, e.g. "粘贴的文字 · 2,500 字.txt". */
export function pasteAttachmentName(text: string): string {
  return `${PASTE_NAME_PREFIX}${codePoints(text).length.toLocaleString("en-US")} 字.txt`;
}
