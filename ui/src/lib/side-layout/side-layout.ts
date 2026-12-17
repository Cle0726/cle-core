/* CLE Kk：只保留上游真正负责状态的“更多”按钮。 */

export interface SideLayoutObserver {
  watch(target: Node, options: { childList: boolean }): void;
  disconnect(): void;
}

export interface SideLayoutWindow {
  document: Document;
  Pinkie?: {
    domWatch?: {
      createObserver(callback: () => void): SideLayoutObserver;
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
  native.classList.add("laolao-classic-more");
  native.setAttribute("type", "button");
}

export function startSideLayoutWatcher(host: SideLayoutWindow): SideLayoutHandle {
  const doc = host.document;
  let frame = 0;
  let disposed = false;

  const scheduleSync = (): void => {
    if (frame) {
      return;
    }
    frame = host.requestAnimationFrame(() => {
      frame = 0;
      syncMoreButton(doc);
    });
  };

  const observer = host.Pinkie?.domWatch?.createObserver(scheduleSync);

  const dispose = (): void => {
    if (disposed) {
      return;
    }
    disposed = true;
    host.removeEventListener?.("pagehide", onPageHide);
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

  syncMoreButton(doc);
  const nav = doc.querySelector("aside.sidebar .sidebar-nav");
  if (nav && observer) {
    observer.watch(nav, { childList: true });
  }

  host.addEventListener("pagehide", onPageHide);

  return { dispose };
}
