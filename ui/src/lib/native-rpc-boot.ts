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
  Object.defineProperty(target, "pinkieNative", {
    value: controller.pinkieNative,
    writable: true,
    enumerable: true,
    configurable: true,
  });
  Object.defineProperty(target, REPLY_KEY, {
    value: controller.handleReply,
    writable: true,
    enumerable: true,
    configurable: true,
  });
  active = controller;
  return controller;
}

/** Test hook: dispose and forget the installed controller. */
export function resetNativeRpcForTests(): void {
  active?.dispose();
  active = null;
}
