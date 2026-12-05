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
  addEventListener(type: string, listener: () => void, options?: { once?: boolean }): void;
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
    if (observer) {
      observer.disconnect();
    }
    if (frame) {
      host.cancelAnimationFrame(frame);
    }
  };

  syncMoreButton(doc);
  const nav = doc.querySelector("aside.sidebar .sidebar-nav");
  if (nav && observer) {
    observer.watch(nav, { childList: true });
  }

  host.addEventListener("pagehide", dispose, { once: true });

  return { dispose };
}
