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
 * - Wires the split (chat-card) toggle: rail button + ⌘J via `createDeskSplitController`,
 *   destroyed together with the controller; still no `window.__*`.
 * - Wires the native desk kit (`createDeskKit`, one instance per boot) into the controller
 *   via `deskKit`; no `window.__*` is published for it.
 * - Inert when the legacy injection already owns `window.__pinkieStudyDesk`.
 */
import { syncNightMode } from "../night-mode-boot.ts";
import { createDeskKit } from "./desk-kit.ts";
import { createDeskSplitController, type DeskSplitController } from "./split.ts";
import {
  createStudyDeskController,
  type StudyDeskController,
  type StudyDeskControllerOptions,
} from "./study-desk.ts";
import type { StudyDeskRequestFn } from "./types.ts";

const LEGACY_DESK = "__pinkieStudyDesk";
const LEGACY_SIDEBAR = "__laolaoSidebar";

type Rpc = (method: string, params: unknown, timeoutMs?: number) => Promise<unknown>;

export type StudyDeskBootTarget = Record<string, unknown> & {
  document?: Document;
  addEventListener?: (type: string, listener: () => void, options?: unknown) => void;
};

export interface StudyDeskBoot {
  controller: StudyDeskController;
  split: DeskSplitController;
  dispose: () => void;
}

export function installStudyDesk(
  target: StudyDeskBootTarget = globalThis as unknown as StudyDeskBootTarget,
  overrides: Partial<StudyDeskControllerOptions> = {},
): StudyDeskBoot | null {
  const doc = target.document;
  if (!doc || Object.hasOwn(target, LEGACY_DESK)) {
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
  const controller = createStudyDeskController({
    gwRequest,
    deskKit: () => kit,
    onApplyNightTheme: syncNightMode,
    document: doc,
    window: target as unknown as Window,
    ...overrides,
  });

  const split = createDeskSplitController({
    desk: () => controller,
    document: doc,
    window: target as unknown as Window,
  });

  const reconcile = (): void => controller.reconcile();
  if (doc.readyState === "loading") {
    doc.addEventListener("DOMContentLoaded", reconcile, { once: true });
  } else {
    reconcile();
  }
  return {
    controller,
    split,
    dispose: () => {
      split.destroy();
      controller.destroy();
    },
  };
}
