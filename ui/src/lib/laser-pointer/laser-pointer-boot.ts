/**
 * K6 laser-pointer boot: wires `createLaserPointer` (first half of the
 * super-pinkie `ui/injections/laolao-laser-pointer.js` port) to the real window.
 *
 * Per the 12-07 19:29 ruling the boot raises `window.__pinkieLaserNative`
 * synchronously, before anything else, and the legacy injection returns at its
 * first line when it sees the flag (super-pinkie guard, same pattern as the
 * metre-prefs boot). Until that guard ships the injection still runs, so the
 * attach decision waits for DOMContentLoaded — by then every deferred injection
 * has run — and stays inert when the injection already published
 * `window.__laolaoLaser`. The two never both draw.
 *
 * When it does attach it publishes the same `window.__laolaoLaser` surface (an
 * existing contract: classic-shell and the 进阶调节 checks read it, it is not a
 * new global; classic-shell's 演示工具设置 calls its `openSettings`) and
 * re-mounts the rail and footer launchers through `Pinkie.domWatch.poll` at
 * the injection's 1.5s, looked up at attach time. The quiet scheduler owns
 * suspend/resume, so there are no polls or active toolbox in Metre. No observers.
 */
import { createLaserPointer, type LaserPointer, type LaserTuning } from "./laser-pointer.ts";

export const NATIVE_FLAG = "__pinkieLaserNative";
export const LEGACY_API = "__laolaoLaser";
const MOUNT_POLL_MS = 1500;

type PinkieLike = {
  domWatch?: {
    poll?: (handler: () => void, ms: number) => unknown;
    placeInRail?: (rail: Element, button: Element) => unknown;
  };
  nativeCapture?: {
    viewport?: () => Promise<string | null> | string | null;
  };
};

type QuietLike = {
  quiet?: boolean;
  register?: (name: string, hooks: { suspend: () => void; resume: () => void }) => unknown;
  unregister?: (name: string) => unknown;
};

const QUIET_KEY = "__pinkieQuiet";

export type LaserPointerTarget = Record<string, unknown> & {
  document?: Document;
  Pinkie?: PinkieLike | null;
  PinkieTuning?: LaserTuning | null;
  [QUIET_KEY]?: QuietLike | null;
};

function readStorage(target: LaserPointerTarget): Storage | null {
  try {
    return (target as unknown as Window).localStorage ?? null;
  } catch {
    return null;
  }
}

/** Attaches now. Null when the legacy injection already owns `window.__laolaoLaser`. */
export function startLaserPointer(target: LaserPointerTarget): LaserPointer | null {
  const doc = target.document;
  if (!doc || Object.hasOwn(target, LEGACY_API)) {
    return null;
  }
  const win = target as unknown as Window;
  const pointer = createLaserPointer({
    doc,
    win,
    storage: readStorage(target),
    tuning: () => target.PinkieTuning,
    quiet: () => target[QUIET_KEY]?.quiet === true,
    captureViewport: () => {
      const fn = target.Pinkie?.nativeCapture?.viewport;
      return typeof fn === "function" ? fn : null;
    },
    placeInRail: (rail, button) => {
      const domWatch = target.Pinkie?.domWatch;
      if (typeof domWatch?.placeInRail !== "function") {
        return false;
      }
      domWatch.placeInRail(rail, button);
      return true;
    },
  });
  Object.defineProperty(target, LEGACY_API, {
    value: Object.freeze({
      toggle: pointer.toggle,
      on: pointer.on,
      off: pointer.off,
      setTool: pointer.setTool,
      openSettings: pointer.openSettings,
      active: pointer.active,
      tool: pointer.tool,
      settings: pointer.settings,
      strokes: pointer.strokes,
      strokePoints: pointer.strokePoints,
      trailPoints: pointer.trailPoints,
      undo: pointer.undo,
      redo: pointer.redo,
      clear: pointer.clear,
    }),
    writable: false,
    enumerable: false,
    configurable: true,
  });
  const disposePointer = pointer.dispose;
  let disposed = false;
  let polling = false;
  let stopPoll: (() => void) | undefined;
  const tick = () => {
    if (!disposed && target[QUIET_KEY]?.quiet !== true) {
      pointer.mountLauncher();
      pointer.mountRail();
    }
  };
  const startPolling = () => {
    if (disposed || polling) {
      return;
    }
    polling = true;
    const domWatch = target.Pinkie?.domWatch;
    if (typeof domWatch?.poll === "function") {
      const handle = domWatch.poll(tick, MOUNT_POLL_MS);
      if (typeof handle === "function") {
        stopPoll = handle as () => void;
      } else if (handle && typeof (handle as { stop?: unknown }).stop === "function") {
        stopPoll = () => (handle as { stop: () => void }).stop();
      }
    } else {
      const id = win.setInterval(tick, MOUNT_POLL_MS);
      stopPoll = () => win.clearInterval(id);
    }
  };
  const stopPolling = () => {
    polling = false;
    stopPoll?.();
    stopPoll = undefined;
  };
  const suspend = () => {
    stopPolling();
    // Unlike a mount tick alone, this also closes settings when the overlay
    // was inactive and stops its RAF/listeners before quiet mode is painted.
    disposePointer();
  };
  const resume = () => {
    if (!disposed && target[QUIET_KEY]?.quiet !== true) {
      tick();
      startPolling();
    }
  };
  const quiet = target[QUIET_KEY];
  if (typeof quiet?.register === "function") {
    quiet.register("laser", { suspend, resume });
  }
  resume();
  pointer.dispose = () => {
    if (disposed) {
      return;
    }
    disposed = true;
    suspend();
    quiet?.unregister?.("laser");
  };
  return pointer;
}

/** Raises the native flag now and attaches at DOMContentLoaded / load (or now once fully loaded). */
export function installLaserPointer(
  target: LaserPointerTarget = globalThis as unknown as LaserPointerTarget,
): void {
  const doc = target.document;
  if (!doc || Object.hasOwn(target, NATIVE_FLAG)) {
    return;
  }
  // Flag first: the legacy injection checks it at its first line.
  Object.defineProperty(target, NATIVE_FLAG, {
    value: true,
    writable: false,
    enumerable: false,
    configurable: true,
  });
  // Only a fully loaded page attaches now. An installed page runs this module
  // at readyState "interactive", ahead of the deferred legacy injection, so
  // "interactive" waits like "loading" (cle-core#675 pattern). Both events are
  // hooked; startLaserPointer is idempotent, so the second one is a no-op.
  if (doc.readyState === "complete") {
    startLaserPointer(target);
    return;
  }
  const start = () => void startLaserPointer(target);
  doc.addEventListener("DOMContentLoaded", start, { once: true });
  (target as unknown as Window).addEventListener?.("load", start, { once: true });
}
