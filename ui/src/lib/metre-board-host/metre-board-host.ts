/**
 * Native host for the Metre "总谱" (board) overlay. Replaces the
 * `window.__pinkieMetreBoard` injection (`laolao-metre-board.js`) for the
 * session-board block: the controller asks this host to open/close and to
 * fill the "all" slot. Publishes nothing on `window`.
 */

export const METRE_BOARD_OPEN_EVENT = "pinkie:metre-board-open";
export const METRE_BOARD_CLOSED_EVENT = "pinkie:metre-board-closed";

export interface MetreBoardHost {
  isOpen: boolean;
  toggle: (name: string) => void;
  fill: (name: string, node: Node) => void;
  keepPlace: (fn: () => void) => void;
  dispose: () => void;
}

export interface MetreBoardHostOptions {
  win?: Window;
  doc?: Document;
}

export function createMetreBoardHost(options: MetreBoardHostOptions = {}): MetreBoardHost {
  const doc = options.doc ?? document;
  const win = options.win ?? (doc.defaultView as Window);
  const root = doc.documentElement;
  let panel: HTMLElement | null = null;
  const slots = new Map<string, HTMLElement>();
  let current: string | null = null;

  const ensurePanel = (): HTMLElement => {
    if (panel) {
      return panel;
    }
    const el = doc.createElement("section");
    el.className = "pk-metre-board";
    el.setAttribute("role", "dialog");
    el.setAttribute("aria-label", "全部会话");
    const close = doc.createElement("button");
    close.type = "button";
    close.className = "pk-metre-board__close";
    close.setAttribute("aria-label", "关闭");
    close.textContent = "×";
    close.addEventListener("click", () => host.toggle(current ?? "all"));
    el.append(close);
    doc.body.append(el);
    panel = el;
    return el;
  };

  const slot = (name: string): HTMLElement => {
    let s = slots.get(name);
    if (!s) {
      s = doc.createElement("div");
      s.className = "pk-metre-board__slot";
      s.dataset.slot = name;
      ensurePanel().append(s);
      slots.set(name, s);
    }
    return s;
  };

  const open = (name: string) => {
    current = name;
    slot(name);
    ensurePanel().hidden = false;
    root.setAttribute("data-metre-board", "overlay");
    win.dispatchEvent(new Event(METRE_BOARD_OPEN_EVENT));
  };

  const closePanel = () => {
    current = null;
    if (panel) {
      panel.hidden = true;
    }
    root.removeAttribute("data-metre-board");
    win.dispatchEvent(new Event(METRE_BOARD_CLOSED_EVENT));
  };

  const host: MetreBoardHost = {
    get isOpen() {
      return current !== null;
    },
    toggle(name) {
      if (current === name) {
        closePanel();
      } else {
        open(name);
      }
    },
    fill(name, node) {
      const s = slot(name);
      if (node.parentNode !== s) {
        s.replaceChildren(node);
      }
    },
    keepPlace(fn) {
      const top = panel?.scrollTop ?? 0;
      fn();
      if (panel) {
        panel.scrollTop = top;
      }
    },
    dispose() {
      if (current !== null) {
        closePanel();
      }
      panel?.remove();
      panel = null;
      slots.clear();
    },
  };
  return host;
}
