import { nativeGameHost } from "../study-desk/game-host.ts";
/**
 * K6 learning-inline boot: native replacement for super-pinkie
 * `ui/injections/laolao-learning-inline.js` (+ `.css`).
 *
 * The injection is the hub of the learning cards: it finds every `[data-pinkie-learning-slot]`
 * the chat timeline (or study desk) renders, mounts a card per learning reference, loads it
 * lazily while it is on screen, journals unsaved input and retries saves, draws the quiz /
 * sentence / MapReduce / function-plot / process-flow cards itself and hands the other kinds to
 * the practice / explore / device renderers. `inline.ts` (#72) only had the protocol helpers;
 * the card shell is ported in `inline-view.ts`. This boot wires it to the page:
 *
 * - slots: the timeline passes `.pinkieLearningCards` / `.pinkieLearningSession`; the shared
 *   `Pinkie.domWatch` observer reports new slots (no observer of its own);
 * - gateway: `__laolaoSidebar.gwRequest`, read on every call (never written), 16 s timeout;
 * - sibling renderers: `Pinkie.learning.practice` / `.explore` / `.devices` / `.library`, each
 *   falling back to the legacy global; `__pinkieChatViewport` / `__pinkieDeskChat` are only read;
 * - IntersectionObserver / ResizeObserver / animation frames / localStorage from the page.
 *
 * Publishes `Pinkie.learning.inline` (`mount`, `hasActivity`, `stats`, as the injection exposed
 * them). `window.__pinkieLearningInline` is only read, never written: when it is already there
 * (or the slot is taken) this boot is inert. Slots are first scanned once every deferred script
 * has run (DOMContentLoaded / load), and the boot also steps aside if the legacy injection turns
 * up later and mounts its own cards, so one slot never shows a card twice.
 * Page styles live in `styles/learning-inline.css` (imported from styles.css).
 */
import {
  createLearningInline,
  type InlineDeviceRenderer,
  type InlineRenderer,
  type LearningInlineApi,
} from "./inline-view.ts";

type AnyRecord = Record<string, unknown>;
type Request = (method: string, params?: unknown, timeoutMs?: number) => Promise<unknown>;

export type LearningInlineBridge = Pick<LearningInlineApi, "mount" | "hasActivity" | "stats"> & {
  dispose: () => void;
};

type ObserverCtor<C> = new (
  callback: C,
  options?: unknown,
) => {
  observe: (target: Element) => void;
  unobserve?: (target: Element) => void;
  disconnect: () => void;
};

type LearningInlineTarget = AnyRecord & {
  document?: Document;
  addEventListener?: Window["addEventListener"];
  removeEventListener?: Window["removeEventListener"];
  dispatchEvent?: Window["dispatchEvent"];
  location?: Location;
  localStorage?: Storage;
  crypto?: { randomUUID?: () => string };
  IntersectionObserver?: ObserverCtor<IntersectionObserverCallback>;
  ResizeObserver?: ObserverCtor<ResizeObserverCallback>;
  setTimeout?: (fn: () => void, ms: number) => unknown;
  clearTimeout?: (handle: unknown) => void;
  queueMicrotask?: (fn: () => void) => void;
  requestAnimationFrame?: (fn: FrameRequestCallback) => number;
  cancelAnimationFrame?: (handle: number) => void;
};

const LEGACY_KEY = "__pinkieLearningInline";
const SIDEBAR_KEY = "__laolaoSidebar";
const VIEWPORT_KEY = "__pinkieChatViewport";
const DESK_CHAT_KEY = "__pinkieDeskChat";
const LEGACY_SIBLINGS = {
  practice: "__pinkieLearningPractice",
  explore: "__pinkieLearningExplore",
  devices: "__pinkieLearningDevices",
  library: "__pinkieLibrary",
} as const;

function asObject(value: unknown): AnyRecord | null | undefined {
  if (value === undefined) {
    return undefined;
  }
  return value !== null && (typeof value === "object" || typeof value === "function")
    ? (value as AnyRecord)
    : null;
}

/** Installs the inline learning cards. Returns the bridge, or null (no document / legacy owns it). */
export function installLearningInline(
  target: LearningInlineTarget = globalThis as unknown as LearningInlineTarget,
): LearningInlineBridge | null {
  const doc = target.document;
  if (!doc || typeof target.addEventListener !== "function") {
    return null;
  }
  if (target[LEGACY_KEY]) {
    return null;
  }
  const pinkieIn = asObject(target.Pinkie);
  if (pinkieIn === null) {
    return null;
  }
  const learningIn = pinkieIn ? asObject(pinkieIn.learning) : undefined;
  if (learningIn === null) {
    return null;
  }
  if (learningIn && Object.hasOwn(learningIn, "inline")) {
    return null;
  }

  const pinkie = pinkieIn ?? {};
  if (pinkie !== pinkieIn) {
    target.Pinkie = pinkie;
  }
  const learning = learningIn ?? {};
  if (learning !== learningIn) {
    pinkie.learning = learning;
  }
  const sibling = (name: keyof typeof LEGACY_SIBLINGS): AnyRecord | undefined => {
    const own = asObject(asObject(asObject(target.Pinkie)?.learning)?.[name]);
    return own || asObject(target[LEGACY_SIBLINGS[name]]) || undefined;
  };
  const timer = <K extends "setTimeout" | "clearTimeout" | "queueMicrotask">(key: K) =>
    (target[key] ?? globalThis[key]) as NonNullable<LearningInlineTarget[K]>;
  const IO = target.IntersectionObserver;
  const RO = target.ResizeObserver;
  const raf = target.requestAnimationFrame;
  const caf = target.cancelAnimationFrame;

  const api = createLearningInline({
    document: doc,
    window: target as unknown as Window,
    request: () => {
      const request = asObject(target[SIDEBAR_KEY])?.gwRequest;
      return typeof request === "function" ? (request as Request) : undefined;
    },
    storage: () => {
      try {
        return target.localStorage ?? null;
      } catch {
        return null;
      }
    },
    uid: () =>
      target.crypto?.randomUUID
        ? target.crypto.randomUUID()
        : `il-${Date.now()}-${Math.random().toString(36).slice(2)}`,
    setTimeout: (fn, ms) => timer("setTimeout").call(target, fn, ms),
    clearTimeout: (handle) => timer("clearTimeout").call(target, handle),
    queueMicrotask: (fn) => timer("queueMicrotask").call(target, fn),
    requestAnimationFrame: (fn) =>
      typeof raf === "function"
        ? raf.call(target, () => fn())
        : Number(timer("setTimeout").call(target, fn, 16)),
    cancelAnimationFrame: (handle) =>
      typeof caf === "function"
        ? caf.call(target, handle)
        : timer("clearTimeout").call(target, handle),
    createResizeObserver: (callback) =>
      typeof RO === "function" ? new RO(() => callback()) : null,
    createIntersectionObserver: (callback, options) =>
      typeof IO === "function"
        ? new IO(
            (entries) => callback(entries as unknown as Parameters<typeof callback>[0]),
            options,
          )
        : null,
    createDomObserver: (callback) => {
      const create = asObject(asObject(target.Pinkie)?.domWatch)?.createObserver;
      return typeof create === "function"
        ? ((create as (cb: MutationCallback) => unknown)((records) =>
            callback(records),
          ) as ReturnType<Parameters<typeof createLearningInline>[0]["createDomObserver"]>)
        : null;
    },
    practice: () => sibling("practice") as InlineRenderer | undefined,
    explore: () => sibling("explore") as InlineRenderer | undefined,
    devices: () => sibling("devices") as InlineDeviceRenderer | undefined,
    library: () =>
      sibling("library") as
        | { open?: (bookId: string, at: AnyRecord) => Promise<unknown> }
        | undefined,
    chatViewport: () =>
      asObject(target[VIEWPORT_KEY]) as
        | { preserve?: (pane: Element, fn: () => void) => void }
        | undefined,
    deskChat: () => {
      const chat = nativeGameHost(target)?.services?.chat;
      if (chat)
        return {
          bind(slot, refs, key) {
            if (slot instanceof HTMLDivElement) chat.bind(slot, refs, key);
          },
        };
      return asObject(target[DESK_CHAT_KEY]) as
        | { bind?: (slot: Element, refs: unknown[], sessionKey: string) => void }
        | undefined;
    },
  });

  let disposed = false;
  const begin = (): void => {
    doc.removeEventListener("DOMContentLoaded", begin);
    target.removeEventListener?.("load", begin);
    if (disposed) {
      return;
    }
    if (target[LEGACY_KEY]) {
      bridge.dispose();
      return;
    }
    api.start();
  };
  // The legacy injection mounts from a microtask after it set its global: if a card is
  // mounted while the global exists, the injection owns the slots and this instance steps aside.
  const onMounted = (): void => {
    if (target[LEGACY_KEY]) {
      bridge.dispose();
    }
  };
  const bridge: LearningInlineBridge = {
    mount: (ref, slot) => api.mount(ref, slot),
    hasActivity: (sessionKey, id) => api.hasActivity(sessionKey, id),
    stats: () => api.stats(),
    dispose: () => {
      if (disposed) {
        return;
      }
      disposed = true;
      doc.removeEventListener("DOMContentLoaded", begin);
      target.removeEventListener?.("load", begin);
      target.removeEventListener?.("pinkie:learning-inline-mounted", onMounted);
      api.stop();
      if (learning.inline === bridge) {
        delete learning.inline;
      }
    },
  };
  Object.defineProperty(learning, "inline", {
    value: bridge,
    enumerable: true,
    configurable: true,
  });
  target.addEventListener("pinkie:learning-inline-mounted", onMounted);
  if (doc.readyState === "complete") {
    begin();
  } else {
    doc.addEventListener("DOMContentLoaded", begin);
    target.addEventListener("load", begin);
  }
  return bridge;
}
