/* CLE Kk：只保留上游真正负责状态的“更多”按钮。 */
import { poll as nativePoll } from "../dom-watch/dom-watch.ts";

export interface SideLayoutObserver {
  watch(target: Node, options: { childList: boolean }): void;
  disconnect(): void;
}

export interface SideLayoutWindow {
  document: Document;
  Pinkie?: {
    domWatch?: {
      createObserver(callback: () => void): SideLayoutObserver;
      poll?(callback: () => void, ms: number): { stop(): void };
    };
  };
  requestAnimationFrame(callback: () => void): number;
  cancelAnimationFrame(handle: number): void;
  addEventListener(type: "pagehide", listener: EventListener): void;
  removeEventListener?(type: "pagehide", listener: EventListener): void;
}

export interface SideLayoutHandle {
  dispose(): void;
}

/* 只删旧注入追加到 nav 直属层的按钮，不能删原生 nav-section 内的按钮。 */
export function syncMoreButton(doc: Document): void {
  const nav = doc.querySelector("aside.sidebar .sidebar-nav");
  if (!nav) {
    return;
  }

  const strayButtons = nav.querySelectorAll(":scope > .laolao-classic-more");
  strayButtons.forEach((node) => {
    if (!node.closest(".nav-section--more")) {
      node.remove();
    }
  });

  const native = nav.querySelector(":scope > .nav-section.nav-section--more > .nav-section__label");
  if (!native) {
    return;
  }
  if (!native.classList.contains("laolao-classic-more")) {
    native.classList.add("laolao-classic-more");
  }
  if (native.getAttribute("type") !== "button") {
    native.setAttribute("type", "button");
  }
}

export function startSideLayoutWatcher(host: SideLayoutWindow): SideLayoutHandle {
  const doc = host.document;
  let frame = 0;
  let disposed = false;

  const scheduleSync = (): void => {
    if (disposed || frame) {
      return;
    }
    frame = host.requestAnimationFrame(() => {
      frame = 0;
      syncMoreButton(doc);
    });
  };

  const observer = host.Pinkie?.domWatch?.createObserver(scheduleSync);
  let observedNav: Element | null = null;
  // The sidebar is mounted asynchronously and can be replaced during a mode change.
  // The existing domWatch scheduler repairs both a missing initial nav and stale observation.
  const refresh = () => {
    if (disposed) {
      return;
    }
    syncMoreButton(doc);
    const nav = doc.querySelector("aside.sidebar .sidebar-nav");
    if (observer && nav !== observedNav) {
      if (observedNav) {
        observer.disconnect();
      }
      observedNav = nav;
      if (nav) {
        observer.watch(nav, { childList: true });
      }
    }
  };
  const poller = host.Pinkie?.domWatch?.poll?.(refresh, 1000) ?? nativePoll(refresh, 1000);

  const dispose = (): void => {
    if (disposed) {
      return;
    }
    disposed = true;
    host.removeEventListener?.("pagehide", onPageHide);
    poller.stop();
    if (observer) {
      observer.disconnect();
    }
    if (frame) {
      host.cancelAnimationFrame(frame);
    }
  };

  // A cached page resumes the same document without running boot again.
  // Keep listening across cache visits so a later real exit still disposes.
  const onPageHide = (event: Event): void => {
    if ("persisted" in event && event.persisted === true) {
      return;
    }
    dispose();
  };

  refresh();

  host.addEventListener("pagehide", onPageHide);

  return { dispose };
}
