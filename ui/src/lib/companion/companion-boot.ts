/**
 * K6-20 companion boot: native replacement for super-pinkie
 * `ui/injections/laolao-companion.js` (+ `laolao-companion.css`, now
 * `ui/src/styles/companion.css`): the 小碧琪 buddy on the composer, its menu
 * (帮我说清楚 / 这是啥意思 / 一句话总结 / 专注 25 分钟), quotes, bursts and the
 * mode ambient canvas.
 *
 * Starts `createCompanionController` with the same lazily read globals the
 * injection used, so a provider that appears or disappears later is picked up
 * on the next use, exactly like the injection's `window.__x?.` lookups:
 *  - `window.__laolaoSidebar.gwRequest` (pinkie.companion.* RPCs) and
 *    `.state.projects`;
 *  - `window.PinkieTuning`, `window.__pinkieRest` (`rest` / `away`),
 *    `window.__pinkieImmersion`, `window.__pinkiePower` (menu 进阶调节),
 *    `window.__pinkieLibrary.askSelection`, `window.__pinkieCompanionPreview`;
 *  - `window.__pinkieBuddyRig` for the WebGL rig (`attach` / `warm`).
 *
 * Registers 「问碧琪」 with the selection-actions registry (legacy
 * `window.__pinkieSelectionActions`, else native `window.Pinkie.selectionActions`)
 * and the controller with `window.__pinkieQuiet` when present.
 *
 * Publishes `window.__pinkieBuddy` with the injection's shape (`rig`, `say`,
 * `setState`, `explain`, `startFocus`, `stopFocus`, `ambient`, `prefs`,
 * `quotes`, `burst`, `onSend`, `toggleMenu`, `openSettings`), read by
 * `laolao-power-settings.js` (writes `prefs.ambient` in place, then
 * `ambient.sync()`) and `laolao-rest.js` (`say`). `prefs` is a live view: reads
 * come from the controller and writes go through `setPref`.
 *
 * Inert when the global is already owned (the legacy injection ran first: the
 * injections are classic scripts in <head>, ahead of this module bundle).
 */
import type { BuddyRigHandle } from "./buddy-rig.ts";
import {
  createCompanionController,
  DEFAULT_COMPANION_PREFS,
  type CompanionController,
  type CompanionControllerOptions,
  type CompanionImmersionProvider,
  type CompanionPrefs,
  type CompanionRpcFn,
  type CompanionSelectionActionDescriptor,
  type CompanionSelectionContext,
  type CompanionTuningProvider,
} from "./companion-controller.ts";

export const COMPANION_KEY = "__pinkieBuddy";
const SIDEBAR_KEY = "__laolaoSidebar";
const REST_KEY = "__pinkieRest";
const IMMERSION_KEY = "__pinkieImmersion";
const POWER_KEY = "__pinkiePower";
const LIBRARY_KEY = "__pinkieLibrary";
const PREVIEW_KEY = "__pinkieCompanionPreview";
const RIG_KEY = "__pinkieBuddyRig";
const QUIET_KEY = "__pinkieQuiet";
const SELECTION_KEY = "__pinkieSelectionActions";

/** The `window.__pinkieBuddy` contract of `laolao-companion.js`. */
export interface CompanionGlobal {
  readonly rig: BuddyRigHandle | null;
  readonly say: (text: string) => void;
  readonly setState: CompanionController["setState"];
  readonly explain: CompanionController["explain"];
  readonly startFocus: CompanionController["startFocus"];
  readonly stopFocus: CompanionController["stopFocus"];
  readonly ambient: CompanionController["ambient"];
  readonly prefs: CompanionPrefs;
  readonly quotes: CompanionController["quotes"];
  readonly burst: CompanionController["burst"];
  readonly onSend: CompanionController["onSend"];
  readonly toggleMenu: CompanionController["toggleMenu"];
  readonly openSettings: CompanionController["openSettings"];
}

export interface CompanionBoot {
  readonly controller: CompanionController;
  readonly api: CompanionGlobal;
  /** Destroys the controller and removes the global (if still ours). */
  dispose(): void;
}

/** Test seams; production reads everything from `target`. */
export type InstallCompanionOptions = Pick<
  CompanionControllerOptions,
  "storage" | "now" | "perfNow" | "random" | "loopIntervalMs" | "isReducedMotion" | "logger"
> & {
  /** Skip `start()` (tests drive `beat()` themselves). */
  readonly autoStart?: boolean;
};

type Target = Record<string, unknown> & { document?: Document };
type SelectionRegistry = { register?: (id: string, action: unknown) => unknown };
type QuietRegistry = {
  register?: (id: string, hooks: { suspend(): void; resume(): void }) => unknown;
  unregister?: (id: string) => unknown;
};

const objectAt = <T>(target: Target, key: string): T | null => {
  const value = target[key];
  return value !== null && typeof value === "object" ? (value as T) : null;
};

/** Live prefs view: enumerable accessors, so `{ ...prefs }` and `prefs.x = v` both work. */
function livePrefs(controller: CompanionController): CompanionPrefs {
  const view = {} as CompanionPrefs;
  for (const key of Object.keys(DEFAULT_COMPANION_PREFS) as Array<keyof CompanionPrefs>) {
    Object.defineProperty(view, key, {
      enumerable: true,
      get: () => controller.getPrefs()[key],
      set: (value: CompanionPrefs[typeof key]) => controller.setPref(key, value),
    });
  }
  return Object.seal(view);
}

function selectionRegistry(target: Target): SelectionRegistry | null {
  const legacy = objectAt<SelectionRegistry>(target, SELECTION_KEY);
  if (typeof legacy?.register === "function") {
    return legacy;
  }
  const native = objectAt<SelectionRegistry>(
    objectAt<Record<string, unknown>>(target, "Pinkie") ?? {},
    "selectionActions",
  );
  return typeof native?.register === "function" ? native : null;
}

/** Installs the companion. Returns the boot, or null (no document / already owned). */
export function installCompanion(
  target: Target = globalThis as unknown as Target,
  options: InstallCompanionOptions = {},
): CompanionBoot | null {
  const doc = target.document;
  if (
    !doc ||
    target[COMPANION_KEY] ||
    Array.from(doc.querySelectorAll<HTMLScriptElement>('script[src*="/laolao-companion.js"]')).some(
      (script) => script.type.toLowerCase() !== "application/x-pinkie-legacy",
    )
  ) {
    return null;
  }
  const win = target as unknown as Window;
  const sidebar = () =>
    objectAt<{ gwRequest?: unknown; state?: { projects?: Record<string, string[]> } }>(
      target,
      SIDEBAR_KEY,
    );
  const rest = () => objectAt<{ rest?: unknown; away?: unknown }>(target, REST_KEY);
  const rigGlobal = () =>
    objectAt<{
      attach?: (figure: HTMLElement) => BuddyRigHandle | null;
      warm?: (srcs: readonly string[]) => void;
    }>(target, RIG_KEY);

  const controllerOptions: CompanionControllerOptions = {
    document: doc,
    window: win,
    storage: options.storage,
    now: options.now,
    perfNow: options.perfNow,
    random: options.random,
    loopIntervalMs: options.loopIntervalMs,
    isReducedMotion: options.isReducedMotion,
    logger: options.logger,
    preview: target[PREVIEW_KEY] === true,
    getProjects: () => sidebar()?.state?.projects ?? {},
    get gwRequest(): CompanionRpcFn | null {
      const rpc = sidebar()?.gwRequest;
      return typeof rpc === "function" ? (rpc as CompanionRpcFn) : null;
    },
    get tuning(): CompanionTuningProvider | null {
      return objectAt<CompanionTuningProvider>(target, "PinkieTuning");
    },
    rest: {
      isResting: () => Boolean(rest()?.rest),
      isAway: () => Boolean(rest()?.away),
    },
    get immersion(): CompanionImmersionProvider | null {
      return objectAt<CompanionImmersionProvider>(target, IMMERSION_KEY);
    },
    get power(): { open(): void } | null {
      const power = objectAt<{ open?: () => void }>(target, POWER_KEY);
      return typeof power?.open === "function" ? (power as { open(): void }) : null;
    },
    askLibrarySelection: (context: CompanionSelectionContext) => {
      const library = objectAt<{ askSelection?: (c: CompanionSelectionContext) => Promise<void> }>(
        target,
        LIBRARY_KEY,
      );
      if (typeof library?.askSelection !== "function") {
        return Promise.reject(new Error("资料库暂时没准备好"));
      }
      return library.askSelection(context);
    },
    rigFactory: (figure) => {
      const provider = rigGlobal();
      return typeof provider?.attach === "function" ? (provider.attach(figure) ?? null) : undefined;
    },
    rigWarmer: (srcs) => rigGlobal()?.warm?.(srcs),
  };
  const controller = createCompanionController(controllerOptions);

  const ask: CompanionSelectionActionDescriptor = controller.createAskSelectionAction();
  selectionRegistry(target)?.register?.(ask.id, ask);
  const quiet = objectAt<QuietRegistry>(target, QUIET_KEY);
  let activeController: CompanionController | null = controller;
  quiet?.register?.("companion", {
    suspend: () => activeController?.suspend(),
    resume: () => activeController?.resume(),
  });

  const api: CompanionGlobal = Object.freeze({
    get rig() {
      return controller.getRig();
    },
    say: (text: string) => controller.say(text),
    setState: controller.setState,
    explain: controller.explain,
    startFocus: controller.startFocus,
    stopFocus: controller.stopFocus,
    ambient: controller.ambient,
    prefs: livePrefs(controller),
    quotes: controller.quotes,
    burst: controller.burst,
    onSend: controller.onSend,
    toggleMenu: controller.toggleMenu,
    openSettings: controller.openSettings,
  });
  Object.defineProperty(target, COMPANION_KEY, {
    value: api,
    writable: true,
    enumerable: true,
    configurable: true,
  });
  if (options.autoStart !== false) {
    controller.start();
  }

  return {
    controller,
    api,
    dispose() {
      if (!activeController) {
        return;
      }
      activeController = null;
      if (target[COMPANION_KEY] === api) {
        quiet?.unregister?.("companion");
        delete target[COMPANION_KEY];
      }
      controller.destroy();
    },
  };
}
