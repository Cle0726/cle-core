import { createObserver } from "../dom-watch/dom-watch.ts";
/**
 * K6-20 startup-home boot: native replacement for super-pinkie
 * `ui/injections/laolao-startup-home.js` (+ `laolao-startup-home.css`, now
 * `ui/src/styles/startup-home.css`): the greeting home page shown on a fresh
 * `/chat` launch, its recent-session rows and the send-from-home handoff.
 *
 * Starts `createStartupHomeController` with the providers the injection read,
 * lazily, so a provider that appears later is used on its next call:
 *  - `window.__laolaoSidebar`: `gwRequest`, `createSession`, `navigateSession`,
 *    `mode`;
 *  - `window.PinkieSessionTools.dispatchSavePending`;
 *  - `window.__laolaoToast` (else the `laolao:toast` event);
 *  - `window.__laolaoStartupHomeClock` / `__laolaoStartupHomeRandom` (test hooks).
 *
 * Two watches the controller leaves to its host (it owns no observers):
 *  - `document.body` child list → re-mount while the home is active, through
 *    the native `lib/dom-watch` observer (the injection used `Pinkie.domWatch`);
 *  - `#laolao-splash` class → `prepareReveal()` once the entry movie starts
 *    leaving (`is-fx-leaving` / `is-leaving`), so the home is in place under the
 *    cover. The controller also listens for `laolao:splash-leaving`, which
 *    nothing dispatches yet; this keeps the injection's behaviour meanwhile.
 *
 * Publishes `window.__laolaoStartupHome` with the injection's shape (`active`,
 * `busy`, `leave`, `mount`, `sendFromHome`, `delegateNativeSend`,
 * `refreshRecent`, `status`), read by `laolao-deep-think.js` /
 * `laolao-web-gpt-collab.js` (`delegateNativeSend`) and `laolao-session-list.js`
 * (`status().draft.key`).
 *
 * Inert when the global is already owned (the injection ran first). Property
 * writable and configurable (#427); the object is frozen.
 */
import {
  createStartupHomeController,
  type StartupHomeController,
  type StartupHomeControllerOptions,
  type StartupHomeRpcFn,
  type StartupHomeStatus,
} from "./startup-home-controller.ts";
import type { StartupHomeLaunchDecision } from "./startup-home-data.ts";

export const STARTUP_HOME_KEY = "__laolaoStartupHome";
const SIDEBAR_KEY = "__laolaoSidebar";
const TOAST_KEY = "__laolaoToast";
const CLOCK_KEY = "__laolaoStartupHomeClock";
const RANDOM_KEY = "__laolaoStartupHomeRandom";

/** The `window.__laolaoStartupHome` contract of `laolao-startup-home.js`. */
export interface StartupHomeGlobal {
  readonly active: boolean;
  readonly busy: boolean;
  readonly leave: StartupHomeController["leave"];
  readonly mount: StartupHomeController["mount"];
  readonly sendFromHome: StartupHomeController["sendFromHome"];
  readonly delegateNativeSend: StartupHomeController["delegateNativeSend"];
  readonly refreshRecent: StartupHomeController["refreshRecent"];
  readonly status: () => StartupHomeStatus;
}

export interface StartupHomeBoot {
  readonly controller: StartupHomeController;
  readonly api: StartupHomeGlobal;
  readonly decision: StartupHomeLaunchDecision;
  /** Stops both watches, destroys the controller and removes the global (if ours). */
  dispose(): void;
}

/** Test seams; production reads everything from `target`. */
export type InstallStartupHomeOptions = Pick<
  StartupHomeControllerOptions,
  "sessionStorage" | "localStorage" | "getHref" | "getNavigationType" | "now"
>;

type Target = Record<string, unknown> & {
  document?: Document;
  MutationObserver?: typeof MutationObserver;
  requestAnimationFrame?: (cb: FrameRequestCallback) => number;
};
type Sidebar = {
  gwRequest?: unknown;
  createSession?: unknown;
  navigateSession?: unknown;
  mode?: unknown;
};
type Observer = { disconnect(): void };

const objectAt = <T>(target: Target, key: string): T | null => {
  const value = target[key];
  return value !== null && typeof value === "object" ? (value as T) : null;
};
const fnAt = <F>(owner: Record<string, unknown> | null, key: string): F | null =>
  owner && typeof owner[key] === "function" ? (owner[key] as F) : null;

/** Native dom-watch observer (no MutationObserver of our own). Body watches use `watch` (subtree, like the injection). */
function observe(
  target: Target,
  node: Node,
  init: MutationObserverInit,
  callback: MutationCallback,
  subtree: boolean,
): Observer {
  const watcher = createObserver(callback, {
    doc: target.document,
    MutationObserverCtor: target.MutationObserver,
  });
  if (subtree) {
    watcher.watch(node, init);
  } else {
    watcher.observe(node, init);
  }
  return watcher;
}

/** Installs the startup home. Returns the boot, or null (no document / already owned). */
export function installStartupHome(
  target: Target = globalThis as unknown as Target,
  options: InstallStartupHomeOptions = {},
): StartupHomeBoot | null {
  const doc = target.document;
  if (!doc || target[STARTUP_HOME_KEY]) {
    return null;
  }
  const win = target as unknown as Window;
  const sidebar = () => objectAt<Sidebar & Record<string, unknown>>(target, SIDEBAR_KEY);
  const sessionTools = () => objectAt<Record<string, unknown>>(target, "PinkieSessionTools");
  const random = fnAt<() => number>(target, RANDOM_KEY);

  const controllerOptions: StartupHomeControllerOptions = {
    document: doc,
    window: win,
    sessionStorage: options.sessionStorage,
    localStorage: options.localStorage,
    getHref: options.getHref,
    getNavigationType: options.getNavigationType,
    now: options.now,
    random: random ?? undefined,
    clock: () => {
      const clock = fnAt<() => Date>(target, CLOCK_KEY);
      return clock ? clock() : new Date();
    },
    get gwRequest(): StartupHomeRpcFn | null {
      return fnAt<StartupHomeRpcFn>(sidebar(), "gwRequest");
    },
    get createSession(): StartupHomeControllerOptions["createSession"] {
      return fnAt<NonNullable<StartupHomeControllerOptions["createSession"]>>(
        sidebar(),
        "createSession",
      );
    },
    get navigateSession(): ((key: string) => void) | null {
      return fnAt<(key: string) => void>(sidebar(), "navigateSession");
    },
    getSidebarMode: () => {
      const mode = sidebar()?.mode;
      return typeof mode === "string" && mode ? mode : undefined;
    },
    isDispatchSavePending: (sessionKey: string) =>
      Boolean(fnAt<(key: string) => unknown>(sessionTools(), "dispatchSavePending")?.(sessionKey)),
    isSideBySideArmed: (sessionKey: string) => {
      const owner = objectAt<Record<string, unknown>>(target, "Pinkie");
      const sideBySide = owner ? objectAt<Record<string, unknown>>(owner, "sideBySide") : null;
      return Boolean(
        fnAt<(key: string) => unknown>(sideBySide, "armed")?.call(sideBySide, sessionKey),
      );
    },
    notify: (message: string) => {
      const toast = fnAt<(m: string) => void>(target, TOAST_KEY);
      if (toast) {
        toast(message);
      } else {
        win.dispatchEvent(new CustomEvent("laolao:toast", { detail: { message } }));
      }
    },
  };
  const controller = createStartupHomeController(controllerOptions);

  const api: StartupHomeGlobal = Object.freeze({
    get active() {
      return controller.active;
    },
    get busy() {
      return controller.busy;
    },
    leave: controller.leave,
    mount: controller.mount,
    sendFromHome: controller.sendFromHome,
    delegateNativeSend: controller.delegateNativeSend,
    refreshRecent: controller.refreshRecent,
    status: controller.getStatus,
  });
  Object.defineProperty(target, STARTUP_HOME_KEY, {
    value: api,
    writable: true,
    enumerable: true,
    configurable: true,
  });

  const decision = controller.start();

  // Re-mount when the app swaps the chat page under <body>, coalesced per frame.
  let frame = 0;
  const raf =
    target.requestAnimationFrame?.bind(target) ??
    ((cb: FrameRequestCallback) => {
      cb(0);
      return 0;
    });
  const bodyWatch = doc.body
    ? observe(
        target,
        doc.body,
        { childList: true },
        () => {
          if (!controller.active || frame) {
            return;
          }
          frame =
            raf(() => {
              frame = 0;
              if (controller.active) {
                controller.mount();
              }
            }) || 0;
        },
        true,
      )
    : null;

  // Prepare the home under the leaving entry movie (see header).
  let splashWatch: Observer | null = null;
  const splash = doc.getElementById("laolao-splash");
  if (splash && controller.active && !controller.getStatus().ready) {
    const check = () => {
      if (splash.classList.contains("is-fx-leaving") || splash.classList.contains("is-leaving")) {
        controller.prepareReveal();
        splashWatch?.disconnect();
        splashWatch = null;
      }
    };
    splashWatch = observe(
      target,
      splash,
      { attributes: true, attributeFilter: ["class"] },
      check,
      false,
    );
    check();
  }
  const stopSplashWatch = () => {
    splashWatch?.disconnect();
    splashWatch = null;
  };
  win.addEventListener("laolao:splash-cleared", stopSplashWatch, { once: true });

  return {
    controller,
    api,
    decision,
    dispose() {
      bodyWatch?.disconnect();
      stopSplashWatch();
      win.removeEventListener("laolao:splash-cleared", stopSplashWatch);
      controller.destroy();
      if (target[STARTUP_HOME_KEY] === api) {
        delete target[STARTUP_HOME_KEY];
      }
    },
  };
}
