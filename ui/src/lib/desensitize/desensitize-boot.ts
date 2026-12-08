/**
 * K6 boot for the native desensitize module.
 *
 * Replaces the legacy `laolao-desensitize.js` boot script: it claims the shared
 * `__pinkieDesensitizeMini` guard (so the legacy script steps aside), wires the
 * DOM / storage / gateway adapters into `createDesensitizeController`, and keeps
 * the composer button in sync via `Pinkie.domWatch.poll` instead of a raw
 * MutationObserver. Nothing (not even CSS) is injected unless the current
 * session is unrestricted, so the pure cle-core baseline stays untouched.
 */
import {
  BTN_CLASS,
  computeIsUnrestricted,
  createDesensitizeController,
  type DesensitizeController,
  type DraftStorage,
} from "./desensitize.ts";

const GUARD_KEY = "__pinkieDesensitizeMini";
const TOAST_KEY = "__laolaoToast";
const SIDEBAR_KEY = "__laolaoSidebar";

const POLL_INTERVAL_MS = 700;

export interface DesensitizeBootHandle {
  readonly controller: DesensitizeController;
  sync(): void;
  dispose(): void;
}

export type DesensitizeBootRoot = Record<string, unknown> & {
  document?: Document;
  location?: { search?: string };
  localStorage?: DraftStorage;
  sessionStorage?: DraftStorage;
  requestAnimationFrame?: (cb: () => void) => number;
  setInterval?: typeof setInterval;
  clearInterval?: typeof clearInterval;
  addEventListener?: (type: string, listener: EventListenerOrEventListenerObject) => void;
  removeEventListener?: (type: string, listener: EventListenerOrEventListenerObject) => void;
  dispatchEvent?: (event: Event) => boolean;
  Pinkie?: { domWatch?: { poll?: (fn: () => void, ms: number) => unknown } };
};

type GwRequestFn = (method: string, payload: unknown, timeoutMs: number) => Promise<unknown>;

function resolveBackingStorage(root: DesensitizeBootRoot): DraftStorage | undefined {
  try {
    return root.sessionStorage ?? root.localStorage;
  } catch {
    // Accessing storage can throw (sandboxed iframes, privacy modes).
    return undefined;
  }
}

function createStorage(root: DesensitizeBootRoot): DraftStorage {
  const backing = resolveBackingStorage(root);
  const memory = new Map<string, string>();
  return {
    getItem(key: string): string | null {
      if (backing) {
        try {
          return backing.getItem(key);
        } catch {
          // Fall through to the in-memory copy.
        }
      }
      return memory.get(key) ?? null;
    },
    setItem(key: string, value: string): void {
      if (backing) {
        try {
          backing.setItem(key, value);
          return;
        } catch {
          // Quota or access failure: keep the draft in memory instead.
        }
      }
      memory.set(key, value);
    },
    removeItem(key: string): void {
      memory.delete(key);
      if (backing) {
        try {
          backing.removeItem(key);
        } catch {
          // Nothing else to clean up.
        }
      }
    },
  };
}

export function installDesensitize(
  root: DesensitizeBootRoot = globalThis as unknown as DesensitizeBootRoot,
): DesensitizeBootHandle | null {
  // Legacy `laolao-desensitize.js` or an earlier call already owns the composer.
  if (root[GUARD_KEY]) {
    return null;
  }
  const doc = root.document;
  if (!doc) {
    return null;
  }
  root[GUARD_KEY] = true;

  const storage = createStorage(root);

  const isUnrestricted = (): boolean => {
    const attr = doc.documentElement?.getAttribute("data-laolao-mode") ?? null;
    const search = root.location?.search ?? "";
    const paramKey = new URLSearchParams(search).get("session") ?? "";
    const activeEl = doc.querySelector<HTMLElement>(
      ".sidebar-recent-session--active[data-session-key]",
    );
    const sessionKey = paramKey || activeEl?.dataset?.sessionKey || "";
    return computeIsUnrestricted(attr, sessionKey);
  };

  const getTextArea = (): HTMLTextAreaElement | null =>
    doc.querySelector<HTMLTextAreaElement>(".agent-chat__composer-combobox textarea") ??
    doc.querySelector<HTMLTextAreaElement>(".agent-chat__composer-shell textarea") ??
    doc.querySelector<HTMLTextAreaElement>("textarea");

  const setTextAreaValue = (ta: HTMLTextAreaElement, value: string): void => {
    const proto =
      doc.defaultView?.HTMLTextAreaElement?.prototype ??
      (typeof HTMLTextAreaElement === "undefined" ? undefined : HTMLTextAreaElement.prototype);
    const setter = proto ? Object.getOwnPropertyDescriptor(proto, "value")?.set : undefined;
    if (setter) {
      setter.call(ta, value);
    } else {
      ta.value = value;
    }
    ta.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
    ta.dispatchEvent(new Event("change", { bubbles: true, composed: true }));
  };

  const toast = (message: string): void => {
    const legacyToast = root[TOAST_KEY];
    if (typeof legacyToast === "function") {
      (legacyToast as (m: string) => void)(message);
      return;
    }
    if (typeof CustomEvent === "undefined") {
      return;
    }
    root.dispatchEvent?.(new CustomEvent("laolao:toast", { detail: { message } }));
  };

  const gwRequest = async (
    method: string,
    payload: unknown,
    timeoutMs: number,
  ): Promise<unknown> => {
    const sidebar = root[SIDEBAR_KEY] as { gwRequest?: GwRequestFn } | undefined;
    const request = sidebar?.gwRequest;
    if (typeof request !== "function") {
      throw new Error("还没连上网关，请稍后再试");
    }
    return request.call(sidebar, method, payload, timeoutMs);
  };

  const controller = createDesensitizeController({
    document: doc,
    storage,
    isUnrestricted,
    getTextArea,
    setTextAreaValue,
    toast,
    setInterval: (fn, ms) => (root.setInterval ?? globalThis.setInterval)(fn, ms),
    clearInterval: (h) => (root.clearInterval ?? globalThis.clearInterval)(h),
    gwRequest,
  });

  const removeButtons = (): void => {
    doc.querySelectorAll(`.${BTN_CLASS}`).forEach((el) => el.remove());
  };

  let disposed = false;

  const render = (): void => {
    if (disposed) {
      return;
    }
    if (!isUnrestricted()) {
      removeButtons();
      controller.closePopover();
      return;
    }
    controller.ensureStyleMounted();
    const actions = doc.querySelector(".agent-chat__composer-actions");
    if (actions) {
      controller.syncButton(actions);
    }
  };

  let frameQueued = false;
  const tick = (): void => {
    if (disposed || frameQueued) {
      return;
    }
    const raf = root.requestAnimationFrame;
    if (typeof raf !== "function") {
      render();
      return;
    }
    frameQueued = true;
    raf.call(root, () => {
      frameQueued = false;
      render();
    });
  };

  const onChange = (): void => {
    tick();
  };

  const pollHandle: unknown = root.Pinkie?.domWatch?.poll?.(tick, POLL_INTERVAL_MS);
  root.addEventListener?.("popstate", onChange);
  root.addEventListener?.("laolao:modechange", onChange);

  const stopPoll = (): void => {
    if (pollHandle === undefined || pollHandle === null) {
      return;
    }
    if (typeof pollHandle === "function") {
      (pollHandle as () => void)();
      return;
    }
    if (typeof pollHandle === "object") {
      const stop = (pollHandle as { stop?: unknown }).stop;
      if (typeof stop === "function") {
        (stop as () => void).call(pollHandle);
        return;
      }
    }
    (root.clearInterval ?? globalThis.clearInterval)(pollHandle as ReturnType<typeof setInterval>);
  };

  render();

  return {
    controller,
    sync: render,
    dispose(): void {
      if (disposed) {
        return;
      }
      disposed = true;
      stopPoll();
      root.removeEventListener?.("popstate", onChange);
      root.removeEventListener?.("laolao:modechange", onChange);
      controller.closePopover();
      removeButtons();
      delete root[GUARD_KEY];
    },
  };
}
