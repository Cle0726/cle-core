/**
 * 轻量模式: one switch for slow computers. While it is on, `html` carries
 * `data-pinkie-lite-mode`; `styles/boot/999-lite-mode.css` strips the wallpaper,
 * frosted glass and decorations, the companion releases its WebGL rig and
 * ambient canvas, and 减少动效 is turned on (the thinking animation keeps
 * running). Switching it off restores the motion setting it found.
 *
 * Publishes `window.Pinkie.lite = { on, set(on) }` and fires
 * `pinkie:lite-change { on }`.
 */

export const LITE_STORAGE_KEY = "pinkie.lite.v1";
// Not `data-pinkie-lite`: that is the retired switch platform-surface removes at
// startup, and the thinking animation stands still while it is set.
export const LITE_ATTRIBUTE = "data-pinkie-lite-mode";
export const LITE_CHANGE_EVENT = "pinkie:lite-change";

const MOTION_KEY = "__pinkieMotion";

/** Stored while on: the motion setting to put back when the switch goes off. */
type MotionBefore = "full" | "reduce";

export type LiteBridge = {
  readonly on: boolean;
  set: (on: boolean) => void;
};

type MotionSwitch = { reduce?: boolean; set?: (reduce: boolean) => void };

export type LiteTarget = {
  document?: Document;
  localStorage?: Storage;
  addEventListener?: (type: string, listener: (event: Event) => void) => void;
  removeEventListener?: (type: string, listener: (event: Event) => void) => void;
  dispatchEvent?: (event: Event) => boolean;
  Pinkie?: { lite?: LiteBridge };
  [MOTION_KEY]?: MotionSwitch | null;
};

export type LiteHandle = { bridge: LiteBridge; dispose: () => void };

/** Installs the switch. Returns null without a DOM or when already installed. */
export function installLiteMode(
  target: LiteTarget = globalThis as unknown as LiteTarget,
): LiteHandle | null {
  const root = target.document?.documentElement;
  if (!root || target.Pinkie?.lite) {
    return null;
  }

  // Kept in memory too, so the switch still works when storage is unavailable.
  let before: MotionBefore | null = null;
  const read = (): MotionBefore | null => {
    try {
      const stored = target.localStorage?.getItem(LITE_STORAGE_KEY);
      return stored === "full" || stored === "reduce" ? stored : null;
    } catch {
      return before;
    }
  };
  const write = (value: MotionBefore | null): void => {
    before = value;
    try {
      if (value === null) {
        target.localStorage?.removeItem(LITE_STORAGE_KEY);
      } else {
        target.localStorage?.setItem(LITE_STORAGE_KEY, value);
      }
    } catch {
      // The attribute and the in-memory value still apply for this window.
    }
  };

  let on = false;
  const apply = (next: boolean): void => {
    if (next === on) {
      return;
    }
    on = next;
    root.toggleAttribute(LITE_ATTRIBUTE, on);
    target.dispatchEvent?.(new CustomEvent(LITE_CHANGE_EVENT, { detail: { on } }));
  };

  const bridge: LiteBridge = Object.freeze({
    get on() {
      return on;
    },
    set(next: boolean) {
      if (next === on) {
        return;
      }
      const motion = target[MOTION_KEY];
      if (next) {
        write(motion?.reduce ? "reduce" : "full");
        apply(true);
        if (!motion?.reduce) {
          motion?.set?.(true);
        }
        return;
      }
      const restore = read() ?? before;
      write(null);
      apply(false);
      // Only undo our own change: a motion setting the user touched since stays.
      if (restore === "full" && motion?.reduce) {
        motion.set?.(false);
      }
    },
  });

  // Another window flipped the switch.
  const onStorage = (event: Event): void => {
    const key = (event as StorageEvent).key;
    if (key === LITE_STORAGE_KEY || key === null) {
      apply(read() !== null);
    }
  };
  target.addEventListener?.("storage", onStorage);

  const pinkie = (target.Pinkie ??= {});
  pinkie.lite = bridge;
  apply(read() !== null);

  return {
    bridge,
    dispose() {
      target.removeEventListener?.("storage", onStorage);
      if (pinkie.lite === bridge) {
        delete pinkie.lite;
      }
      root.removeAttribute(LITE_ATTRIBUTE);
    },
  };
}
