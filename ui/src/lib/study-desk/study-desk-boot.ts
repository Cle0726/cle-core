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
import { createDeskConversationController } from "./conversation.ts";
import { createDeskSplitController } from "./split.ts";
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

  const win = target as unknown as Window;
  // Lazy refs: the controller needs split/conversation hooks, and both need the controller.
  let split: ReturnType<typeof createDeskSplitController> | null = null;
  let conversation: ReturnType<typeof createDeskConversationController> | null = null;
  const controller = createStudyDeskController({
    gwRequest,
    onApplyNightTheme: syncNightMode,
    onSendDeskChat: async (text) => {
      await conversation?.send(text);
    },
    onOpenSplit: () => split?.open(),
    document: doc,
    window: win,
    ...overrides,
  });
  split = createDeskSplitController({ desk: () => controller, document: doc, window: win });
  conversation = createDeskConversationController({
    desk: () => controller,
    isSplitOpen: () => split?.isOpen() ?? false,
    openSplit: () => split?.open(),
    closeSplit: () => split?.close(),
    document: doc,
    window: win,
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
      conversation?.destroy();
      split?.destroy();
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
      conversation?.destroy();
      split?.destroy();
      controller.destroy();
    },
  };
}
