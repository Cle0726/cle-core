// DOM-level keyboard target guards for Metre global shortcuts (K8-3 §3.4 B).
//
// Translates a browser `KeyboardEvent` into the pure `ShortcutKeyEvent` shape
// consumed by `ShortcutRouter`, inspecting the full shadow-piercing
// `composedPath()` (with a `deepActiveElement` fallback for synthetic window
// events) so typing inside Shadow DOM inputs (`<metre-composer-bar>`,
// `<metre-find-bar>`, `<metre-memory-editor>`), embedded code editors
// (`<metre-workbench-pane>` / Monaco / CodeMirror), or while a modal dialog is
// open matches the legacy `laolao-metre-keymap.js` / `laolao-metre-find.js`
// guard rules without leaking DOM access into `shortcut-router.ts`.

import type { ShortcutKeyEvent } from "./shortcut-router.js";

/** Elements where bare character shortcuts (such as `?`) must remain text input. */
export const TYPING_TARGET_SELECTOR =
  'input, textarea, select, [contenteditable]:not([contenteditable="false"]), [role="combobox"], [role="listbox"], [role="textbox"]';

/** Embedded editor / workbench hosts that own their own `?` and `Ctrl/Cmd+F`. */
export const EDITOR_TARGET_SELECTOR =
  ".monaco-editor, .monaco-diff-editor, .cm-editor, .pk-wb, .pk-wb-host, .pk-wb-quick, [data-workbench-editor], metre-workbench-pane";

/** Open modal dialogs that suppress bare `?` shortcut help. */
export const MODAL_SELECTOR = 'dialog[open], [aria-modal="true"]';

function isElementNode(node: unknown): node is Element {
  return (
    typeof node === "object" &&
    node !== null &&
    "nodeType" in node &&
    (node as { readonly nodeType: unknown }).nodeType === 1
  );
}

function isShadowRootNode(node: unknown): node is ShadowRoot {
  return (
    typeof node === "object" &&
    node !== null &&
    "host" in node &&
    "nodeType" in node &&
    (node as { readonly nodeType: unknown }).nodeType === 11
  );
}

/** Walks `activeElement` across open ShadowRoots to find the real focused element. */
export function deepActiveElement(
  doc: Document | null = typeof document !== "undefined" ? document : null,
): Element | null {
  if (!doc) {
    return null;
  }
  let current: Element | null = doc.activeElement;
  const visited = new Set<Element>();
  while (current && !visited.has(current)) {
    visited.add(current);
    const next = current.shadowRoot?.activeElement ?? null;
    if (!next || next === current) {
      break;
    }
    current = next;
  }
  return current;
}

/** True when `element` (or an ancestor in its tree) is a typing control. */
export function isTypingElement(element: Element | null): boolean {
  if (!element) {
    return false;
  }
  if (typeof element.closest === "function" && element.closest(TYPING_TARGET_SELECTOR) !== null) {
    return true;
  }
  return (element as Partial<HTMLElement>).isContentEditable === true;
}

/** True when `element` sits inside an embedded code editor or workbench pane. */
export function isEditorElement(element: Element | null): boolean {
  if (!element || typeof element.closest !== "function") {
    return false;
  }
  return element.closest(EDITOR_TARGET_SELECTOR) !== null;
}

/** True when `element` sits inside an open modal dialog. */
export function isInsideModalElement(element: Element | null): boolean {
  if (!element || typeof element.closest !== "function") {
    return false;
  }
  return element.closest(MODAL_SELECTOR) !== null && !isHiddenElement(element);
}

function isHiddenElement(element: Element): boolean {
  // A native dialog can keep aria-modal and its children mounted after close().
  let current: Element | null = element;
  while (current) {
    if (current.closest("[hidden], dialog:not([open])")) {
      return true;
    }
    const root: Node = current.getRootNode();
    current = isShadowRootNode(root) ? root.host : null;
  }
  return false;
}

function hasOpenModalInSubtree(root: ParentNode, visited: Set<ParentNode>): boolean {
  if (visited.has(root)) {
    return false;
  }
  visited.add(root);
  if (typeof root.querySelectorAll === "function") {
    for (const candidate of root.querySelectorAll(MODAL_SELECTOR)) {
      if (!isHiddenElement(candidate)) {
        return true;
      }
    }
    for (const el of root.querySelectorAll("*")) {
      if (el.shadowRoot && !isHiddenElement(el)) {
        if (hasOpenModalInSubtree(el.shadowRoot, visited)) {
          return true;
        }
      }
    }
  }
  return false;
}

/**
 * Checks whether any visible `dialog[open]` or `[aria-modal="true"]` is mounted
 * in the document or inside the supplied ShadowRoot / subtree.
 */
export function hasOpenModal(
  root: ParentNode | null = null,
  doc: Document | null = typeof document !== "undefined" ? document : null,
): boolean {
  const visited = new Set<ParentNode>();
  if (root && hasOpenModalInSubtree(root, visited)) {
    return true;
  }
  if (doc && hasOpenModalInSubtree(doc, visited)) {
    return true;
  }
  return false;
}

function pushShadowAncestors(start: Element, out: Element[], seen: Set<Element>): void {
  let current: Element | null = start;
  while (current && !seen.has(current)) {
    seen.add(current);
    out.push(current);
    if (current.parentElement) {
      current = current.parentElement;
      continue;
    }
    const rootNode: Node | null =
      typeof current.getRootNode === "function" ? current.getRootNode() : null;
    current = isShadowRootNode(rootNode) && isElementNode(rootNode.host) ? rootNode.host : null;
  }
}

/**
 * Collects every Element along the event's shadow-piercing propagation path.
 * Falls back to the deepest focused element when the event was dispatched
 * directly on `window` or `document` (common in synthetic tests).
 */
export function collectEventPathElements(
  event: Event,
  doc: Document | null = typeof document !== "undefined" ? document : null,
): readonly Element[] {
  const elements: Element[] = [];
  const seen = new Set<Element>();
  const add = (node: unknown): void => {
    if (isElementNode(node) && !seen.has(node)) {
      seen.add(node);
      elements.push(node);
    }
  };

  if (typeof event.composedPath === "function") {
    for (const entry of event.composedPath()) {
      add(entry);
    }
  }
  add(event.target);

  if (elements.length === 0) {
    const focused = deepActiveElement(doc);
    if (focused) {
      pushShadowAncestors(focused, elements, seen);
    }
  }
  return elements;
}

/**
 * Converts a browser `KeyboardEvent` into the pure `ShortcutKeyEvent` consumed
 * by `ShortcutRouter`, populating the typing/editor/modal guard flags.
 */
export function toShortcutKeyEvent(
  event: KeyboardEvent,
  root: ParentNode | null = null,
  doc: Document | null = typeof document !== "undefined" ? document : null,
): ShortcutKeyEvent {
  const path = collectEventPathElements(event, doc);
  const isTypingTarget = path.some((el) => isTypingElement(el));
  const isEditorTarget = path.some((el) => isEditorElement(el));
  // Synthetic keydowns sent to window/document never reach the focused
  // control, even when the path above falls back to that control.
  const isLocalEscapeTarget =
    event.key === "Escape" &&
    isElementNode(event.target) &&
    path[0]?.hasAttribute("data-metre-local-escape") === true;
  const needsModalCheck =
    event.key === "?" &&
    !event.ctrlKey &&
    !event.metaKey &&
    !event.altKey &&
    !isTypingTarget &&
    !isEditorTarget;
  const isModalOpen = needsModalCheck
    ? path.some((el) => isInsideModalElement(el)) || hasOpenModal(root, doc)
    : false;

  return {
    key: event.key,
    code: event.code,
    metaKey: event.metaKey,
    ctrlKey: event.ctrlKey,
    shiftKey: event.shiftKey,
    altKey: event.altKey,
    repeat: event.repeat,
    isComposing: event.isComposing,
    keyCode: event.keyCode,
    isTypingTarget,
    isEditorTarget,
    isLocalEscapeTarget,
    isModalOpen,
  };
}
