/**
 * N3a native-rpc boot: native replacement for the bridge half of super-pinkie
 * `ui/injections/laolao-native.js`.
 *
 * Publishes `window.pinkieNative` (page -> shell request/reply) and
 * `window.__pinkieNativeReply` (shell -> page reply) on top of
 * {@link createNativeRpc}. No visible change.
 *
 * Guard: when the legacy injection already owns `window.__pinkieNativeBridge`
 * (or either global above), this installer is inert so nothing runs twice.
 * It deliberately does NOT publish `__pinkieNativeBridge` itself: that object
 * also carries not-yet-migrated parts (openSettings, shouldNotify, onChat),
 * and claiming the name would make a late legacy injection bail out entirely.
 *
 * Late legacy coexistence: `laolao-native.js` is a defer script, so it can run
 * after this module and plain-assign both globals. They are accessors so that
 * hand-over is lossless: an assigned `pinkieNative` takes over new requests,
 * and an assigned `__pinkieNativeReply` is chained behind the native one, so
 * every reply reaches both. Each side only resolves request ids in its own
 * pending map and ignores the rest, which keeps requests the native bridge sent
 * before the hand-over from hanging until their timeout.
 */
import {
  createNativeRpc,
  type NativeRpcController,
  type NativeRpcWindowLike,
} from "./native-rpc/index.ts";

type NativeTarget = Record<string, unknown> &
  Partial<NativeRpcWindowLike> & {
    addEventListener?: (type: string, listener: (event: Event) => void) => void;
    dispatchEvent?: (event: Event) => boolean;
  };

const REPLY_KEY = "__pinkieNativeReply";
const SIDEBAR_KEY = "__laolaoSidebar";
const LEGACY_KEYS = ["__pinkieNativeBridge", "pinkieNative", REPLY_KEY] as const;

let active: NativeRpcController | null = null;
let unpublish: (() => void) | null = null;

function gatewayRequest(
  target: NativeTarget,
): (method: string, params?: Record<string, unknown>, timeout?: number) => Promise<unknown> {
  return (method, params, timeout) => {
    const rpc = (
      target[SIDEBAR_KEY] as { gwRequest?: (...args: unknown[]) => Promise<unknown> } | undefined
    )?.gwRequest;
    return typeof rpc === "function"
      ? rpc(method, params, timeout)
      : Promise.reject(new Error("网关未连接"));
  };
}

/** Installs the native bridge globals. Returns the controller, or null when inert. */
export function installNativeRpc(
  target: NativeTarget = globalThis as unknown as NativeTarget,
): NativeRpcController | null {
  if (!target.location || LEGACY_KEYS.some((key) => Object.hasOwn(target, key))) {
    return null;
  }
  const controller = createNativeRpc({
    win: target as unknown as NativeRpcWindowLike,
    request: gatewayRequest(target),
    getSidebarMode: () => (target[SIDEBAR_KEY] as { mode?: string } | undefined)?.mode,
    onPrefsChange: (prefs) => {
      target.dispatchEvent?.(new CustomEvent("pinkie:prefs-change", { detail: prefs }));
    },
  });
  type Reply = (reqId: string, payload: unknown) => void;
  let lateRequest: NativeRpcController["pinkieNative"] | null = null;
  let lateReply: Reply | null = null;
  const reply: Reply = (reqId, payload) => {
    controller.handleReply(reqId, payload);
    lateReply?.(reqId, payload);
  };
  Object.defineProperty(target, "pinkieNative", {
    get: () => lateRequest ?? controller.pinkieNative,
    set: (value: unknown) => {
      lateRequest =
        typeof value === "function" ? (value as NativeRpcController["pinkieNative"]) : null;
    },
    enumerable: true,
    configurable: true,
  });
  Object.defineProperty(target, REPLY_KEY, {
    get: () => reply,
    set: (value: unknown) => {
      lateReply = typeof value === "function" && value !== reply ? (value as Reply) : null;
    },
    enumerable: true,
    configurable: true,
  });
  const owned = {
    pinkieNative: Object.getOwnPropertyDescriptor(target, "pinkieNative")?.get,
    [REPLY_KEY]: Object.getOwnPropertyDescriptor(target, REPLY_KEY)?.get,
  };
  const release = () => {
    for (const [key, getter] of Object.entries(owned)) {
      if (!getter || Object.getOwnPropertyDescriptor(target, key)?.get !== getter) {
        continue;
      }
      const legacy = key === "pinkieNative" ? lateRequest : lateReply;
      if (legacy) {
        // A late legacy owner may still have requests pending. Keep its own
        // callback and descriptor alive rather than deleting its globals.
        Object.defineProperty(target, key, {
          value: legacy,
          writable: true,
          configurable: true,
          enumerable: true,
        });
      } else {
        delete target[key];
      }
    }
  };
  const dispose = controller.dispose;
  controller.dispose = () => {
    dispose();
    release();
    if (active === controller) {
      active = null;
      unpublish = null;
    }
  };
  unpublish = release;
  active = controller;
  return controller;
}

/** Test hook: dispose and forget the installed controller. */
export function resetNativeRpcForTests(): void {
  active?.dispose();
  active = null;
  // Drop our accessors too, so an `isolate: false` run cannot leak them into the next file.
  unpublish?.();
  unpublish = null;
}
