/** Shared notice outlet used by migrated sidebar consumers and legacy injections. */
export const SIDEBAR_TOAST_KEY = "__laolaoToast";
const TOAST_EVENT = "laolao:toast";
const TOAST_CLASS = "laolao-toast";
const VISIBLE_CLASS = "laolao-toast--show";
const DURATION_MS = 2600;
type ToastHost = Window & { [SIDEBAR_TOAST_KEY]?: unknown };

/**
 * Install only when the legacy publisher is absent. The legacy script may
 * also load afterwards: our listener, animation and timeout must then yield
 * immediately, including when it reuses the same status element.
 */
export function installSidebarToast(
  win: Window | null = typeof window === "undefined" ? null : window,
): (() => void) | null {
  if (!win) {
    return null;
  }
  const browser = win;
  const host = browser as ToastHost;
  if (host[SIDEBAR_TOAST_KEY] != null) {
    return null;
  }
  let ownedNode: HTMLElement | null = null;
  let timer: number | undefined;
  let frame: number | undefined;
  const ownsSlot = () => host[SIDEBAR_TOAST_KEY] === toast;
  const yieldNode = () => ownedNode?.removeAttribute("data-k6-sidebar-native");
  const cancelPending = () => {
    browser.clearTimeout(timer);
    if (frame !== undefined) {
      browser.cancelAnimationFrame(frame);
    }
    timer = undefined;
    frame = undefined;
  };
  function toast(text: string): void {
    if (!ownsSlot()) {
      yieldNode();
      cancelPending();
      return;
    }
    if (typeof text !== "string" || !text.trim() || !browser.document.body) {
      return;
    }
    let el = browser.document.querySelector<HTMLElement>(`.${TOAST_CLASS}`);
    if (!el) {
      el = browser.document.createElement("div");
      el.className = TOAST_CLASS;
      el.setAttribute("data-k6-sidebar-native", "");
      el.setAttribute("role", "status");
      el.setAttribute("aria-live", "polite");
      browser.document.body.appendChild(el);
      ownedNode = el;
    }
    el.textContent = text;
    cancelPending();
    const notice = el;
    frame = browser.requestAnimationFrame(() => {
      frame = undefined;
      if (ownsSlot()) {
        notice.classList.add(VISIBLE_CLASS);
      } else {
        yieldNode();
      }
    });
    timer = browser.setTimeout(() => {
      timer = undefined;
      // A hidden window paints no frame until it returns. Showing the notice
      // then, after its time is up, would leave it on screen for good.
      if (frame !== undefined) {
        browser.cancelAnimationFrame(frame);
        frame = undefined;
      }
      if (ownsSlot()) {
        notice.classList.remove(VISIBLE_CLASS);
      } else {
        yieldNode();
      }
    }, DURATION_MS);
  }
  const onToast = (event: Event) => {
    const message = (event as CustomEvent<{ message?: unknown } | undefined>).detail?.message;
    if (typeof message === "string") {
      toast(message);
    }
  };
  host[SIDEBAR_TOAST_KEY] = toast;
  browser.addEventListener(TOAST_EVENT, onToast);
  return () => {
    cancelPending();
    browser.removeEventListener(TOAST_EVENT, onToast);
    if (ownsSlot()) {
      delete host[SIDEBAR_TOAST_KEY];
      ownedNode?.remove();
    } else {
      yieldNode();
    }
  };
}
