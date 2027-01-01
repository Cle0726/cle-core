/**
 * K6 selection-actions toolbar: native replacement for the DOM half of
 * super-pinkie's `ui/injections/laolao-selection-actions.js` (the shared,
 * viewport-anchored toolbar shown for a chat text selection).
 *
 * K6-15 already ported the registry (`selection-actions-controller.ts`, on
 * `window.Pinkie.selectionActions`) and the pure placement rules
 * (`selection-actions-helpers.ts`). This module adds what only the injection
 * did: judging the current selection, the `role="toolbar"` host, its buttons
 * and position, and the selection/pointer/scroll/Escape wiring, 1:1 with the
 * injection.
 *
 * Registrants (laolao-companion / learning-stage / study-desk-vocab) still call
 * `window.__pinkieSelectionActions.register(id, action)`, so while the legacy
 * injection is absent this publishes that same contract name as a compat
 * bridge forwarding into the native registry, like night-mode / first-person /
 * image-viewer boots do for theirs. It is a no-op-setter accessor (#432), and
 * nothing is installed while the legacy injection owns the name. No observer,
 * no `!important`, no CSS (the `.pinkie-selection-actions` rules ship with the
 * companion styles).
 *
 * Source: ui/injections/laolao-selection-actions.js
 */
import type { SelectionActionsController } from "./selection-actions-controller.ts";
import {
  clampSelectionPosition,
  isSelectionTextAllowed,
  isSelectionWithinBounds,
  orderActions,
  resolveSelectionAnchor,
  type ActionRegistration,
  type SelectionActionsContext,
  type SelectionRect,
  type ViewportRect,
} from "./selection-actions-helpers.ts";

// Legacy globals: the registrants' contract name, and the library module this reads.
const LEGACY_BRIDGE = "__pinkieSelectionActions";
const LEGACY_LIBRARY = "__pinkieLibrary";
const THREAD = "[data-pinkie-reading], .chat-thread";
const DESK_BOX = "#pinkie-study-desk :is(.pkp-fb, .pk-sheet, .pk-drill-q)";

type LibraryReader = { selectionSource?: (source: unknown) => unknown };

type LegacyAction = Omit<ActionRegistration, "id"> & { id?: string };

export interface SelectionToolbarTarget {
  document: Document;
  addEventListener(type: string, listener: EventListener, options?: AddEventListenerOptions): void;
  removeEventListener(type: string, listener: EventListener, options?: EventListenerOptions): void;
  [key: string]: unknown;
}

export interface SelectionToolbar {
  /** The `register(id, action)` bridge published on `window.__pinkieSelectionActions`. */
  bridge: { register(id: string, action: LegacyAction): void };
  /** Re-evaluates the selection on the next animation frame. */
  schedule(): void;
  /** The toolbar element once it has been shown (tests, diagnostics). */
  host(): HTMLElement | null;
  dispose(): void;
}

type Candidate = SelectionActionsContext & {
  range: Range;
  anchor: Element;
  focus: Element;
  thread: Element;
  visible: SelectionRect[];
  forward: boolean;
};

/**
 * Installs the toolbar and the compat bridge. Returns null while the legacy
 * injection owns `__pinkieSelectionActions`, or without a native registry.
 */
export function installSelectionToolbar(
  registry: SelectionActionsController | null,
  target: SelectionToolbarTarget = globalThis as unknown as SelectionToolbarTarget,
): SelectionToolbar | null {
  const doc = target.document;
  if (!doc || !registry || registry.isLegacyActive() || Object.hasOwn(target, LEGACY_BRIDGE)) {
    return null;
  }
  const raf =
    typeof target.requestAnimationFrame === "function"
      ? (target.requestAnimationFrame as (cb: () => void) => number).bind(target)
      : (cb: () => void) => setTimeout(cb, 16) as unknown as number;
  const visualViewport = target.visualViewport as VisualViewport | null | undefined;
  const buttons = new WeakMap<ActionRegistration, HTMLElement>();
  let host: HTMLElement | null = null;
  let pending = 0;
  let dragging = false;
  let dismissed = false;
  let point: { x: number; y: number; text: string } | null = null;
  let last: Candidate | null = null;

  const viewport = (): ViewportRect => ({
    left: visualViewport?.offsetLeft || 0,
    top: visualViewport?.offsetTop || 0,
    width: visualViewport?.width || Number(target.innerWidth) || 0,
    height: visualViewport?.height || Number(target.innerHeight) || 0,
  });
  const elementOf = (node: Node | null): Element | null =>
    node?.nodeType === Node.ELEMENT_NODE ? (node as Element) : (node?.parentElement ?? null);

  const candidate = (): Candidate | null => {
    const selection = doc.getSelection();
    // Selection.toString() can flush layout on every auto-follow scroll.
    if (!selection || !selection.rangeCount || selection.isCollapsed) {
      return null;
    }
    const text = selection.toString().trim();
    if (!isSelectionTextAllowed(text)) {
      return null;
    }
    const range = selection.getRangeAt(0);
    const anchor = elementOf(selection.anchorNode);
    const focus = elementOf(selection.focusNode);
    if (!anchor || !focus) {
      return null;
    }
    const deskBox = anchor.closest(DESK_BOX);
    const sameDesk = Boolean(deskBox) && focus.closest(DESK_BOX) === deskBox;
    const thread = sameDesk ? deskBox : anchor.closest(THREAD);
    if (!thread || (!sameDesk && focus.closest(THREAD) !== thread)) {
      return null;
    }
    const reading = thread.hasAttribute("data-pinkie-reading");
    if (!sameDesk && !reading && (!anchor.closest(".chat-text") || !focus.closest(".chat-text"))) {
      return null;
    }
    const view = viewport();
    const bounds = thread.getBoundingClientRect();
    const box = { left: bounds.left, top: bounds.top, width: bounds.width, height: bounds.height };
    const visible = [...range.getClientRects()].filter((rect) =>
      isSelectionWithinBounds(rect, view, box),
    );
    if (!visible.length) {
      return null;
    }
    const nativeLibrary = (target.Pinkie as { learning?: { library?: LibraryReader } } | undefined)
      ?.learning?.library;
    // A native null means this selection has no reading source. Do not re-query
    // the legacy owner and accidentally attach a different book's context.
    const library =
      typeof nativeLibrary?.selectionSource === "function"
        ? nativeLibrary
        : (target[LEGACY_LIBRARY] as LibraryReader | undefined);
    return {
      text,
      range: range.cloneRange(),
      anchor,
      focus,
      thread,
      visible,
      forward:
        selection.anchorNode === range.startContainer &&
        selection.anchorOffset === range.startOffset,
      desk: sameDesk,
      assistant: anchor.closest(".chat-group.assistant"),
      library: reading
        ? (library?.selectionSource?.({ text, anchor, focus, range }) ?? null)
        : null,
    };
  };

  const hide = () => {
    if (!host || host.hidden) {
      return;
    }
    if (host.hasAttribute("popover") && host.matches(":popover-open")) {
      host.hidePopover();
    }
    host.hidden = true;
  };

  const ensureHost = (): HTMLElement => {
    if (host) {
      return host;
    }
    const node = doc.createElement("div");
    node.className = "pinkie-selection-actions";
    node.setAttribute("role", "toolbar");
    node.setAttribute("aria-label", "选中文字的操作");
    node.hidden = true;
    if (typeof node.showPopover === "function") {
      node.setAttribute("popover", "manual");
    }
    node.addEventListener("pointerdown", (event) => {
      if (event.button === 0) {
        event.preventDefault();
      }
    });
    doc.body.append(node);
    host = node;
    return node;
  };

  const buttonFor = (action: ActionRegistration): HTMLElement | null => {
    let button = buttons.get(action);
    if (button) {
      return button;
    }
    button = action.create() ?? undefined;
    if (!button) {
      return null;
    }
    (button as HTMLButtonElement).type = "button";
    button.addEventListener("click", (event) => {
      event.preventDefault();
      const current = candidate() ?? last;
      hide();
      dismissed = true;
      if (current?.thread.isConnected) {
        action.run(current);
      }
    });
    buttons.set(action, button);
    return button;
  };

  const update = () => {
    pending = 0;
    const selected = candidate();
    if (!selected || dragging || dismissed) {
      hide();
      return;
    }
    const available = orderActions(registry.getActions(), selected);
    const nodes = available.map(buttonFor).filter((node): node is HTMLElement => Boolean(node));
    if (!nodes.length) {
      hide();
      return;
    }
    const bar = ensureHost();
    // Backwards, because removing from the live collection shifts later indexes.
    for (let index = bar.children.length - 1; index >= 0; index -= 1) {
      const child = bar.children[index] as HTMLElement;
      if (!nodes.includes(child)) {
        child.remove();
      }
    }
    nodes.forEach((node, index) => {
      if (bar.children[index] !== node) {
        bar.insertBefore(node, bar.children[index] ?? null);
      }
    });
    bar.hidden = false;
    if (bar.hasAttribute("popover") && !bar.matches(":popover-open")) {
      bar.showPopover();
    }
    const size = bar.getBoundingClientRect();
    // A multi-line selection's bounding box can span most of the page. Use
    // the focus line, or the right-click point when it is inside the selection.
    const anchor = resolveSelectionAnchor(selected.visible, selected.forward, point, selected.text);
    if (anchor) {
      const { left, top } = clampSelectionPosition(anchor, viewport(), size);
      const x = `${left}px`;
      const y = `${top}px`;
      if (bar.style.left !== x) {
        bar.style.left = x;
      }
      if (bar.style.top !== y) {
        bar.style.top = y;
      }
    }
    last = selected;
  };

  const schedule = () => {
    if (!pending) {
      pending = raf(update);
    }
  };

  const sameRange = (a: Candidate, b: Candidate) =>
    a.text === b.text &&
    a.range.startContainer === b.range.startContainer &&
    a.range.startOffset === b.range.startOffset &&
    a.range.endContainer === b.range.endContainer &&
    a.range.endOffset === b.range.endOffset;

  const listeners: Array<[EventTarget, string, EventListener, AddEventListenerOptions | boolean]> =
    [];
  const on = (
    node: EventTarget | null | undefined,
    type: string,
    listener: EventListener,
    options: AddEventListenerOptions | boolean = false,
  ) => {
    if (!node) {
      return;
    }
    node.addEventListener(type, listener, options);
    listeners.push([node, type, listener, options]);
  };

  on(doc, "selectionchange", () => {
    const selected = candidate();
    // A collapsed native selection ends the previous dismissal, even when
    // the next keyboard selection has exactly the same endpoints.
    if (dismissed && doc.getSelection()?.isCollapsed) {
      dismissed = false;
    }
    if (dismissed && selected && last && !sameRange(selected, last)) {
      dismissed = false;
    }
    schedule();
  });
  on(
    doc,
    "pointerdown",
    (event) => {
      if (host?.contains(event.target as Node)) {
        return;
      }
      dismissed = false;
      point = null;
      dragging = (event as PointerEvent).button === 0;
      hide();
    },
    true,
  );
  on(
    doc,
    "pointerup",
    (event) => {
      if (host?.contains(event.target as Node)) {
        return;
      }
      dragging = false;
      const selected = candidate();
      const pointer = event as PointerEvent;
      point = selected ? { x: pointer.clientX, y: pointer.clientY, text: selected.text } : null;
      schedule();
    },
    true,
  );
  on(
    doc,
    "contextmenu",
    (event) => {
      const selected = candidate();
      if (!selected) {
        return;
      }
      const mouse = event as MouseEvent;
      point = { x: mouse.clientX, y: mouse.clientY, text: selected.text };
      dragging = false;
      dismissed = false;
      schedule();
    },
    true,
  );
  on(
    doc,
    "scroll",
    () => {
      point = null;
      schedule();
    },
    { capture: true, passive: true },
  );
  on(
    target as unknown as EventTarget,
    "resize",
    () => {
      point = null;
      schedule();
    },
    { passive: true },
  );
  on(visualViewport, "resize", schedule, { passive: true });
  on(visualViewport, "scroll", schedule, { passive: true });
  on(doc, "keydown", (event) => {
    if ((event as KeyboardEvent).key === "Escape") {
      hide();
      dismissed = true;
    }
  });
  for (const name of ["pinkie:session-selected", "laolao:modechange"]) {
    on(target as unknown as EventTarget, name, () => {
      last = null;
      point = null;
      dragging = false;
      dismissed = false;
      hide();
      schedule();
    });
  }

  const bridge = Object.freeze({
    register(id: string, action: LegacyAction) {
      registry.register(id, { ...action, id });
      schedule();
    },
  });
  // Native installed first, so it wins: a late `__pinkieSelectionActions = …`
  // write is ignored instead of throwing (see model-name-util-boot.ts, #432).
  Object.defineProperty(target, LEGACY_BRIDGE, {
    get: () => bridge,
    set: () => {},
    enumerable: true,
    configurable: false,
  });

  return {
    bridge,
    schedule,
    host: () => host,
    dispose() {
      for (const [node, type, listener, options] of listeners) {
        node.removeEventListener(type, listener, options);
      }
      listeners.length = 0;
      host?.remove();
      host = null;
    },
  };
}
