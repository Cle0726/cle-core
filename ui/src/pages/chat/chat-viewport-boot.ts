/**
 * K6 chat viewport boot: installs {@link createChatViewport} (the native
 * replacement for super-pinkie `ui/injections/laolao-perf.js`).
 *
 * Compat bridge for the callers that already use the injection's contract name
 * (`laolao-learning-inline`, `laolao-process-card`, `laolao-resume`, and
 * cle-core's own chat-timeline-view): `window.__pinkieChatViewport = { install,
 * dispose, follow, capture, restore, preserve, inspect }`, published as a
 * no-op-setter accessor like the other boots (#432). No new global name.
 *
 * Load order: cle-core's module runs before the deferred injection, so the
 * injection finds this bridge, calls its idempotent `install()` and returns
 * (laolao-perf.js line 9). If an injection already owns the name, this stays
 * inert and {@link getChatViewport} returns null.
 */
import {
  createChatViewport,
  type ChatViewport,
  type ChatViewportApi,
  type ChatViewportOptions,
} from "./chat-viewport.ts";

const BRIDGE = "__pinkieChatViewport";
const PERF_MARKER = "__laolaoPerf";

// The skin can load the entry twice, with and without its cache query. Keep
// native ownership on the installation target, not in either module instance.
const NATIVE_VIEWPORT = Symbol.for("cle.chatViewport");

/** The installed native viewport, or null while a legacy injection owns it. */
export function getChatViewport(target: object = globalThis): ChatViewport | null {
  return (target as { [NATIVE_VIEWPORT]?: ChatViewport })[NATIVE_VIEWPORT] ?? null;
}

export function installChatViewport(
  target: Record<string, unknown> = globalThis as unknown as Record<string, unknown>,
  options?: ChatViewportOptions,
): ChatViewport | null {
  if (Object.hasOwn(target, BRIDGE)) {
    return null;
  }
  const viewport = createChatViewport(options);
  // This boolean was published by the legacy install/dispose pair and is
  // read by downstream compatibility checks (e.g. metre-pins). Keep it tied
  // to the controller even when native callers use the viewport directly.
  let installed = false;
  const marker = Object.getOwnPropertyDescriptor(target, PERF_MARKER);
  if (!marker || marker.configurable) {
    Object.defineProperty(target, PERF_MARKER, {
      get: () => installed,
      set: () => {},
      enumerable: true,
      configurable: false,
    });
  }
  const publishMarker = (next: boolean) => {
    installed = next;
    if (marker && !marker.configurable && marker.writable) {
      target[PERF_MARKER] = installed;
    }
  };
  const install = viewport.install;
  const dispose = viewport.dispose;
  viewport.install = () => {
    install();
    publishMarker(true);
  };
  viewport.dispose = () => {
    dispose();
    publishMarker(false);
  };
  const bridge: ChatViewportApi = {
    install: viewport.install,
    dispose: viewport.dispose,
    follow: viewport.follow,
    capture: viewport.capture,
    restore: viewport.restore,
    preserve: viewport.preserve,
    inspect: viewport.inspect,
  };
  Object.defineProperty(target, BRIDGE, {
    get: () => bridge,
    set: () => {},
    enumerable: true,
    configurable: false,
  });
  Object.defineProperty(target, NATIVE_VIEWPORT, { value: viewport });
  viewport.install();
  return viewport;
}
