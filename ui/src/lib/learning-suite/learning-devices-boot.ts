/**
 * K6 learning-devices boot: native replacement for super-pinkie
 * `ui/injections/laolao-learning-devices.js` (+ `laolao-learning-devices-engine.js`,
 * which that injection loaded with a dynamic `import()`).
 *
 * The injection draws nothing by itself: it hands the learning cards a renderer
 * for interactive device labs (zener / 74LS138 / 74LS151 / 74LS161), illustrated
 * guides and pointer-memory traces. This boot wires the existing
 * `devices-view.ts` + `devices-engine.ts` (#72 / #128) to the page instead of
 * adding a second implementation:
 * - `document`, `requestAnimationFrame`, `cancelAnimationFrame` and
 *   `ResizeObserver` come from the page (no ResizeObserver: the pointer arrows
 *   draw once, like the injection);
 * - `ready` is kept for the injection's contract. The engine is bundled, so it
 *   is already settled and `render` never needs the injection's
 *   「正在准备交互图…」 placeholder or its `pinkie:learning-device-ready` redraw.
 *
 * Publishes `Pinkie.learning.devices` (`ready`, `render`, `renderMemory`,
 * `applyPatch`, `cleanup`). `window.__pinkieLearningDevices` is only read, never
 * written: when it is already there (or the slot is taken) this boot is inert.
 * Page styles live in `styles/learning-devices.css` (imported from styles.css).
 */
import { createDevices, type DevicesApi, type ResizeObserverLike } from "./devices-view.ts";

type AnyRecord = Record<string, unknown>;

export type LearningDevicesBridge = DevicesApi & {
  ready: Promise<void>;
  dispose: () => void;
};

type LearningDevicesTarget = AnyRecord & {
  document?: Document;
  requestAnimationFrame?: (callback: FrameRequestCallback) => number;
  cancelAnimationFrame?: (handle: number) => void;
  ResizeObserver?: new (callback: ResizeObserverCallback) => ResizeObserverLike;
};

const LEGACY_KEY = "__pinkieLearningDevices";

function asObject(value: unknown): AnyRecord | null | undefined {
  if (value === undefined) {
    return undefined;
  }
  return value !== null && (typeof value === "object" || typeof value === "function")
    ? (value as AnyRecord)
    : null;
}

/** Installs the learning-devices renderer. Returns it, or null (no document / legacy owns it). */
export function installLearningDevices(
  target: LearningDevicesTarget = globalThis as unknown as LearningDevicesTarget,
): LearningDevicesBridge | null {
  const doc = target.document;
  if (!doc) {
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
  if (learningIn && Object.hasOwn(learningIn, "devices")) {
    return null;
  }

  const raf = target.requestAnimationFrame;
  const caf = target.cancelAnimationFrame;
  const Observer = target.ResizeObserver;
  const api = createDevices({
    document: doc,
    requestAnimationFrame: (callback) =>
      typeof raf === "function" ? raf.call(target, () => callback()) : 0,
    cancelAnimationFrame: (handle) => {
      if (typeof caf === "function") {
        caf.call(target, handle);
      }
    },
    createResizeObserver: (callback) =>
      typeof Observer === "function" ? new Observer(() => callback()) : null,
  });

  const pinkie = pinkieIn ?? {};
  if (pinkie !== pinkieIn) {
    target.Pinkie = pinkie;
  }
  const learning = learningIn ?? {};
  if (learning !== learningIn) {
    pinkie.learning = learning;
  }
  const bridge: LearningDevicesBridge = {
    ...api,
    ready: Promise.resolve(),
    dispose: () => {
      if (learning.devices === bridge) {
        delete learning.devices;
      }
    },
  };
  Object.defineProperty(learning, "devices", {
    value: bridge,
    enumerable: true,
    configurable: true,
  });
  return bridge;
}
