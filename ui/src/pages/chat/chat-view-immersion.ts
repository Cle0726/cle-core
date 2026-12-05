/**
 * Host wiring for `lib/immersion`: starts the single document-wide
 * `createImmersion` controller the first time a chat view mounts, and
 * disposes it once the last one unmounts.
 *
 * `createImmersion` targets `.card.chat` / `.chat-thread` by querying the
 * whole document, so this is a document-level singleton rather than a
 * per-pane instance. A split view mounts two `renderChat()` calls at once,
 * so callers are reference-counted: `ensureChatImmersion()` on mount,
 * `releaseChatImmersion()` on unmount, exactly once each per mounted
 * `.card.chat` section.
 */

import { createImmersion, type Immersion } from "../../lib/immersion/index.ts";

let immersion: Immersion | null = null;
let refCount = 0;

/** Starts the shared immersion controller on the first call; later calls just bump the ref count. */
export function ensureChatImmersion(doc: Document = document, win: Window = window): void {
  refCount += 1;
  if (immersion) {
    return;
  }
  immersion = createImmersion({
    doc,
    win,
    matchMedia: (query: string) =>
      typeof win.matchMedia === "function" ? win.matchMedia(query) : { matches: false },
    requestAnimationFrame: (callback) => win.requestAnimationFrame(callback),
    cancelAnimationFrame: (handle) => win.cancelAnimationFrame(handle),
    now: () => Date.now(),
    setTimeout: (callback, ms) => win.setTimeout(callback, ms) as unknown as number,
    clearTimeout: (handle) => win.clearTimeout(handle),
    observe: (target, options, callback) => {
      const observer = new MutationObserver(callback);
      observer.observe(target, options);
      return observer;
    },
    poll: (fn, ms) => {
      win.setInterval(fn, ms);
    },
  });
  immersion.start();
}

/** Releases one `ensureChatImmersion()` call; disposes the controller once the count reaches zero. */
export function releaseChatImmersion(): void {
  if (refCount <= 0) {
    return;
  }
  refCount -= 1;
  if (refCount === 0 && immersion) {
    immersion.dispose();
    immersion = null;
  }
}
