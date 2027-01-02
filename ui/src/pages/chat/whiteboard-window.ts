import type { WhiteboardDomRefs } from "./whiteboard-render.ts";
import { decorateWhiteboardButton } from "./whiteboard-toolbar.ts";

// Keep a single document model, editor and sync queue. Only the live dialog moves.
export function createWhiteboardWindow(
  owner: Window,
  refs: WhiteboardDomRefs,
  callbacks: {
    commit: () => void;
    close: () => void;
    releaseBackdrop: () => void;
    restore: () => void;
    failed: () => void;
    paste: (event: ClipboardEvent) => void;
    keyup: (event: KeyboardEvent) => void;
    night: () => boolean;
  },
) {
  let popup: Window | null = null;
  const { dialog, detachBtn, windowSizeBtn } = refs;

  function updateButton(detached: boolean) {
    windowSizeBtn.hidden = detached;
    detachBtn.textContent = detached ? "收回" : "独立窗口";
    detachBtn.title = detached ? "收回到碧琪窗口" : "在独立窗口打开白板";
    decorateWhiteboardButton(detachBtn, detached ? "dock" : "detach", true);
  }

  function syncTheme() {
    popup?.document.documentElement.toggleAttribute("data-pinkie-night", callbacks.night());
  }

  function dock(closeWindow = true) {
    const child = popup;
    if (!child) {
      return;
    }
    popup = null;
    child.removeEventListener("pagehide", closed);
    child.removeEventListener("pinkie:whiteboard-close", closed);
    child.removeEventListener("keyup", callbacks.keyup);
    child.removeEventListener("resize", callbacks.commit);
    child.removeEventListener("paste", callbacks.paste);
    owner.removeEventListener("pagehide", callbacks.close);
    callbacks.commit();
    owner.document.body.append(dialog);
    dialog.classList.remove("is-detached");
    updateButton(false);
    if (closeWindow && !child.closed) {
      child.close();
    }
  }

  function closed() {
    dock(false);
    callbacks.close();
  }

  async function open(): Promise<boolean> {
    if (popup && !popup.closed) {
      popup.focus();
      return true;
    }
    // Opening must happen synchronously inside the click, before loading the small board stylesheet.
    try {
      const child = owner.open(
        "about:blank#pinkie-whiteboard",
        "_blank",
        "popup,width=920,height=680",
      );
      if (!child) {
        callbacks.failed();
        return false;
      }
      popup = child;
      child.addEventListener("pagehide", closed);
      child.addEventListener("pinkie:whiteboard-close", closed);
      owner.addEventListener("pagehide", callbacks.close);
      const { default: css } = await import("../../styles/chat/whiteboard.css?inline");
      if (popup !== child) {
        return false;
      }
      if (child.closed) {
        closed();
        return false;
      }
      const doc = child.document;
      const style = doc.createElement("style");
      style.textContent = css;
      doc.head.append(style);
      doc.title = "白板";
      doc.documentElement.lang = "zh-CN";
      for (const el of [doc.documentElement, doc.body]) {
        el.style.margin = "0";
        el.style.padding = "0";
        el.style.width = "100%";
        el.style.height = "100%";
        el.style.overflow = "hidden";
      }
      syncTheme();
      callbacks.commit();
      callbacks.releaseBackdrop();
      dialog.classList.remove("is-floating");
      dialog.classList.add("is-detached");
      dialog.setAttribute("aria-modal", "false");
      for (const name of ["top", "bottom", "left", "right", "width", "height"]) {
        dialog.style.removeProperty(name);
      }
      updateButton(true);
      doc.body.append(dialog);
      child.addEventListener("keyup", callbacks.keyup);
      child.addEventListener("resize", callbacks.commit);
      child.addEventListener("paste", callbacks.paste);
      dialog.focus({ preventScroll: true });
      return true;
    } catch {
      dock();
      callbacks.restore();
      callbacks.failed();
      return false;
    }
  }

  async function toggle(): Promise<boolean> {
    if (popup) {
      dock();
      callbacks.restore();
      return false;
    }
    return open();
  }

  return {
    open,
    toggle,
    dock,
    syncTheme,
    get current() {
      return popup;
    },
  };
}
