// Pure Pinkie new-session keyboard-shortcut guard (K6-26, laolao-sidebar.js:
// isNewSessionShortcut). Ported 1:1 from the injection's decision logic. No
// DOM/window globals: the caller reads the real KeyboardEvent and the actual
// `event.target.closest(editorSelector)` check, and passes the result in as
// `insideEditor`.

export interface ShortcutEventInput {
  key: string;
  metaKey: boolean;
  ctrlKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
  repeat: boolean;
  defaultPrevented: boolean;
  /** True when the event target is inside an embedded code/workbench editor. */
  insideEditor: boolean;
}

/**
 * True when `event` is the new-session shortcut (Cmd/Ctrl+N) and should be
 * handled here rather than left to an embedded editor (Monaco/CodeMirror/
 * workbench) that defines its own Ctrl+N behavior.
 */
export function isNewSessionShortcutEvent(event: ShortcutEventInput): boolean {
  if (
    event.defaultPrevented ||
    event.repeat ||
    event.altKey ||
    event.shiftKey ||
    !(event.metaKey || event.ctrlKey) ||
    String(event.key || "").toLowerCase() !== "n"
  ) {
    return false;
  }
  return !event.insideEditor;
}
