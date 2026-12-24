import { createObserver } from "../dom-watch/dom-watch.ts";

const progressOwners = new WeakMap<HTMLElement, () => void>();

/**
 * Static startup paints the fill using scaleX; the FX painter instead sets
 * its physical width. Legacy motion writers can still run during FX, so
 * reconcile just these two nodes before paint rather than changing their API
 * or depending on the old stylesheet's important transform override.
 */
export function installSplashProgressOwnership(doc: Document | undefined): void {
  const host = doc?.getElementById?.("laolao-splash");
  const fill = host?.querySelector<HTMLElement>(".laolao-splash__progress-fill");
  if (!host || !fill || progressOwners.has(host) || !doc?.defaultView) {
    return;
  }
  const track = host.querySelector('[role="progressbar"]');
  const win = doc.defaultView;
  let owned = false;
  let staticTransform = "";
  let authoredValue: string | null | undefined;
  const release = (): void => {
    observer.disconnect();
    win.removeEventListener("laolao:splash-cleared", release);
    progressOwners.delete(host);
  };
  const reconcile = (): void => {
    if (!host.isConnected) {
      release();
      return;
    }
    if (host.classList.contains("laolao-splash--fx")) {
      if (!owned) {
        owned = true;
        // The style writer only needs watching during the animated handoff.
        observer.observe(fill, { attributes: true, attributeFilter: ["style"] });
        staticTransform = fill.style.transform;
        authoredValue = track?.getAttribute("aria-valuenow");
      }
      const authored = fill.style.transform;
      if (authored) {
        staticTransform = authored;
        authoredValue = track?.getAttribute("aria-valuenow");
        fill.style.removeProperty("transform");
      }
    } else if (owned) {
      owned = false;
      if (!fill.style.transform) {
        // Native motion keeps aria in sync while letting FX own the pixels.
        // Preserve the last authored transform, unless the native writer
        // advanced the logical progress without a competing transform.
        const value = track?.getAttribute("aria-valuenow");
        const percent = value == null ? Number.NaN : Number(value);
        fill.style.transform =
          value !== authoredValue && Number.isFinite(percent)
            ? `scaleX(${Math.max(0, Math.min(100, percent)) / 100})`
            : staticTransform;
      }
      // A startup controller only attempts FX once. Abort returns to static;
      // there is no need to keep observing it until the splash disappears.
      release();
    }
  };
  const observer = createObserver(reconcile);
  progressOwners.set(host, () => {
    reconcile();
    release();
  });
  observer.observe(host, { attributes: true, attributeFilter: ["class"] });
  // The splash is a direct child of its host. Detect independent removal
  // without observing the app subtree or waiting for a controller event.
  if (host.parentNode) {
    observer.observe(host.parentNode, { childList: true });
  }
  win.addEventListener("laolao:splash-cleared", release, { once: true });
  reconcile();
}

export function disposeSplashProgressOwnership(host: HTMLElement): void {
  progressOwners.get(host)?.();
}
