/**
 * N10 study-desk boot: mounts the native Study Desk host
 * (replaces super-pinkie `ui/injections/laolao-study-desk.js`).
 *
 * - Builds one `createStudyDeskController` with injected collaborators; it
 *   publishes NO `window.__*` global of its own.
 * - Reads (never adds) the legacy `__laolaoSidebar.gwRequest` for the gateway RPC.
 * - Passes `syncNightMode` as `onApplyNightTheme` so the day/night toggle
 *   (study-desk.ts `toggleTheme`) re-applies `html[data-pinkie-night]` through
 *   the single native writer (see #805 7504139955).
 * - Inert when the DOM already carries the legacy `laolao-study-desk.js` script entry
 *   (the head fragment ships it as type="application/x-pinkie-legacy" until
 *   laolao-quiet.js activates it after DOMContentLoaded, so no global exists yet).
 */
import { syncNightMode } from "../night-mode-boot.ts";
import { createDeskKit } from "./desk-kit.ts";
import {
  createStudyDeskController,
  type StudyDeskController,
  type StudyDeskControllerOptions,
} from "./study-desk.ts";
import type { StudyDeskRequestFn } from "./types.ts";

const LEGACY_DESK_SCRIPT = 'script[src*="/laolao-study-desk.js"]';
const LEGACY_SIDEBAR = "__laolaoSidebar";

type Rpc = (method: string, params: unknown, timeoutMs?: number) => Promise<unknown>;

export type StudyDeskBootTarget = Record<string, unknown> & {
  document?: Document;
  addEventListener?: (type: string, listener: () => void, options?: unknown) => void;
};

export interface StudyDeskBoot {
  controller: StudyDeskController;
  dispose: () => void;
}

export function installStudyDesk(
  target: StudyDeskBootTarget = globalThis as unknown as StudyDeskBootTarget,
  overrides: Partial<StudyDeskControllerOptions> = {},
): StudyDeskBoot | null {
  const doc = target.document;
  if (!doc || doc.querySelector(LEGACY_DESK_SCRIPT)) {
    return null;
  }
  const gwRequest: StudyDeskRequestFn = (async (
    method: string,
    params?: Record<string, unknown>,
    timeoutMs?: number,
  ) => {
    const rpc = (target[LEGACY_SIDEBAR] as { gwRequest?: Rpc } | undefined)?.gwRequest;
    if (typeof rpc !== "function") {
      throw new Error("网关未连接");
    }
    return rpc(method, params ?? {}, timeoutMs);
  }) as StudyDeskRequestFn;

  const kit = createDeskKit({ document: doc });
  // Handbook actions (#635 deps) wired natively; `controller` is read lazily at call time.
  // `...overrides` still wins so later views (lesson #587, drill #575) can replace any of them.
  let controller: StudyDeskController;
  const openPage = (id: string): void => controller.openOtherPage(id);
  controller = createStudyDeskController({
    gwRequest,
    deskKit: () => kit,
    onApplyNightTheme: syncNightMode,
    onStartDrill: (opts) => {
      void controller.startSet({ source: opts.source, scope: opts.scope, task: opts.task });
    },
    onRevealOrigin: () => openPage("deskchat"),
    onOpenLessonPoint: (point) => {
      void controller.askBiqi(`讲讲这个考点：${point.k ?? ""}${point.i ?? ""}`);
    },
    onOpenMaterials: () => openPage("library"),
    onRetryWrongAttempt: async (attemptId) => {
      await controller.startSet({ source: "wrong", retryAttempt: attemptId, task: "retry" });
    },
    onOpenLibraryPage: () => openPage("library"),
    document: doc,
    window: target as unknown as Window,
    ...overrides,
  });

  let disposed = false;
  const onReady = (): void => {
    if (disposed) {
      return;
    }
    // The legacy injection may have been inserted while the document was loading:
    // yield to it instead of running two desks.
    if (doc.querySelector(LEGACY_DESK_SCRIPT)) {
      disposed = true;
      controller.destroy();
      return;
    }
    controller.reconcile();
  };
  if (doc.readyState === "loading") {
    doc.addEventListener("DOMContentLoaded", onReady, { once: true });
  } else {
    onReady();
  }
  return {
    controller,
    dispose: () => {
      disposed = true;
      doc.removeEventListener("DOMContentLoaded", onReady);
      controller.destroy();
    },
  };
}
