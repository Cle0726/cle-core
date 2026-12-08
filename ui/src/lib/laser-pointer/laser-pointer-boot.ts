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
 * the injection's 1.5s, looked up at attach time. No observers.
 */
import { createLaserPointer, type LaserPointer, type LaserTuning } from "./laser-pointer.ts";

export const NATIVE_FLAG = "__pinkieLaserNative";
export const LEGACY_API = "__laolaoLaser";
const MOUNT_POLL_MS = 1500;

type PinkieLike = {
  domWatch?: { poll?: (handler: () => void, ms: number) => unknown };
};

export type LaserPointerTarget = Record<string, unknown> & {
  document?: Document;
  Pinkie?: PinkieLike | null;
  PinkieTuning?: LaserTuning | null;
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
  // The re-mount tick goes quiet on dispose(): the interval fallback is
  // cleared, and a domWatch.poll handle is stopped when it hands one back.
  let disposed = false;
  const tick = () => {
    if (!disposed) {
      pointer.mountRail();
      pointer.mountLauncher();
    }
  };
  let stopPoll: (() => void) | undefined;
  const poll = target.Pinkie?.domWatch?.poll;
  if (typeof poll === "function") {
    const handle = poll(tick, MOUNT_POLL_MS);
    if (typeof handle === "function") {
      stopPoll = handle as () => void;
    }
  } else {
    const id = win.setInterval(tick, MOUNT_POLL_MS);
    stopPoll = () => win.clearInterval(id);
  }
  const disposePointer = pointer.dispose;
  pointer.dispose = () => {
    disposed = true;
    stopPoll?.();
    disposePointer();
  };
  pointer.mountLauncher();
  pointer.mountRail();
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
