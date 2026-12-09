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
 *   via `deskKit`; no `window.__*` is published for it. Created after the inert check;
 *   the kit is lazy (`#pk-sprite` is appended on the first star), so creating it adds no DOM.
 * - Inert when the DOM already carries the legacy `laolao-study-desk.js` script entry
 *   (the head fragment ships it as type="application/x-pinkie-legacy" until
 *   laolao-quiet.js activates it after DOMContentLoaded, so no global exists yet).
 *   The legacy split rides on the same host, so yielding here also keeps ⌘J from
 *   being bound twice on `document`.
 */
import { syncNightMode } from "../night-mode-boot.ts";
import { createDeskConversationController } from "./conversation.ts";
import { createDeskChatController, type DeskChatController } from "./desk-chat.ts";
import { createDeskKit } from "./desk-kit.ts";
import { createDeskSplitController, type DeskSplitController } from "./split.ts";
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
  chat: DeskChatController;
  split: DeskSplitController;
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
  const kit = createDeskKit({ document: doc });
  let controller: StudyDeskController | null = null;
  const split = createDeskSplitController({
    desk: () => controller,
    document: doc,
    window: win,
  });
  const conversation = createDeskConversationController({
    desk: () => controller,
    isSplitOpen: () => split.isOpen(),
    openSplit: () => split.open(),
    closeSplit: () => split.close(),
    document: doc,
    window: win,
  });
  const chat = createDeskChatController({
    kit: () => kit,
    desk: () => controller,
    conversation: () => conversation,
    openSplit: () => split.open(),
    document: doc,
    window: win,
  });

  controller = createStudyDeskController({
    gwRequest,
    deskKit: () => kit,
    onApplyNightTheme: syncNightMode,
    onSendDeskChat: (text) => chat.send(text),
    onOpenSplit: () => split.open(),
    onRevealOrigin: (origin) => {
      chat.reveal(origin);
    },
    document: doc,
    window: win,
    ...overrides,
  });
  const desk = controller;

  let disposed = false;
  const teardown = (): void => {
    if (disposed) {
      return;
    }
    disposed = true;
    chat.destroy();
    conversation.destroy();
    split.destroy();
    desk.destroy();
  };
  const onReady = (): void => {
    if (disposed) {
      return;
    }
    // The legacy injection may have been inserted while the document was loading:
    // yield to it instead of running two desks (and two ⌘J listeners).
    if (doc.querySelector(LEGACY_DESK_SCRIPT)) {
      teardown();
      return;
    }
    desk.reconcile();
    split.addButton();
    conversation.sync();
  };
  if (doc.readyState === "loading") {
    doc.addEventListener("DOMContentLoaded", onReady, { once: true });
  } else {
    onReady();
  }
  return {
    controller: desk,
    chat,
    split,
    dispose: () => {
      doc.removeEventListener("DOMContentLoaded", onReady);
      teardown();
    },
  };
}
