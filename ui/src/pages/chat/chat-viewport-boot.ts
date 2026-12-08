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

let active: ChatViewport | null = null;

/** The installed native viewport, or null while a legacy injection owns it. */
export function getChatViewport(): ChatViewport | null {
  return active;
}

export function installChatViewport(
  target: Record<string, unknown> = globalThis as unknown as Record<string, unknown>,
  options?: ChatViewportOptions,
): ChatViewport | null {
  if (Object.hasOwn(target, BRIDGE)) {
    return null;
  }
  const viewport = createChatViewport(options);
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
  viewport.install();
  active = viewport;
  return viewport;
}
