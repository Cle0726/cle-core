import type { LearningLibraryApi } from "../learning-suite/library-view.ts";
import type { LearningNotesApi } from "../learning-suite/stage-view.ts";
import { syncNightMode } from "../night-mode-boot.ts";
import { loadKatex } from "../rich-math/render-markdown-math.ts";
import { installLessonView } from "../study-desk-views/lesson-wire.ts";
import { createRewardController } from "../study-desk-views/reward.ts";
import { createDeskConversationController } from "./conversation.ts";
import { createDeskChatController, type DeskChatController } from "./desk-chat.ts";
import { createDeskKit } from "./desk-kit.ts";
import { deskMotion } from "./desk-motion.ts";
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
 * - Wires desk-chat: `createDeskConversationController` (split chat card / full view) and
 *   `createDeskChatController` (receipts, strip, selection menu); the controller's
 *   send / open-split / reveal callbacks route to them. All are torn down with the host.
 * - Inert when the DOM already carries the legacy `laolao-study-desk.js` script entry
 *   (the head fragment ships it as type="application/x-pinkie-legacy" until
 *   laolao-quiet.js activates it after DOMContentLoaded, so no global exists yet).
 *   The legacy split rides on the same host, so yielding here also keeps ⌘J from
 *   being bound twice on `document`.
 */
import { bindGameHost, nativeGameHost } from "./game-host.ts";
import { createDeskSplitController, type DeskSplitController } from "./split.ts";
import {
  createStudyDeskController,
  type StudyDeskController,
  type StudyDeskControllerOptions,
} from "./study-desk.ts";
import type { StudyDeskRequestFn } from "./types.ts";

const LEGACY_DESK_SCRIPT = 'script[src*="/laolao-study-desk.js"]';
const LEGACY_SIDEBAR = "__laolaoSidebar";
const LEGACY_TOAST = "__laolaoToast";

// One live boot per target (module-level, no `window.__*`): a second install returns the
// first instead of stacking a second split button, ⌘J listener and chat controller.
const live = new WeakMap<object, StudyDeskBoot>();

type Rpc = (method: string, params: unknown, timeoutMs?: number) => Promise<unknown>;

export type StudyDeskBootTarget = Record<string, unknown> & {
  document?: Document;
  addEventListener?: (type: string, listener: () => void, options?: unknown) => void;
};

export interface StudyDeskBoot {
  controller: StudyDeskController;
  split: DeskSplitController;
  chat: DeskChatController;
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
  const existing = live.get(target);
  if (existing) {
    return existing;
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

  // The desk can be mounted before the learning library and may run with
  // legacy providers still installed. Read the running provider per action.
  const learning = () =>
    (
      target.Pinkie as
        | {
            learning?: {
              notes?: Partial<LearningNotesApi>;
              library?: Pick<LearningLibraryApi, "open" | "shelf" | "state" | "closeReader">;
            };
          }
        | undefined
    )?.learning;
  const learningNotes = () =>
    learning()?.notes ??
    (Reflect.get(target, "__pinkieLearningNotes") as Partial<LearningNotesApi> | undefined);
  const learningLibrary = () =>
    learning()?.library ??
    (Reflect.get(target, "__pinkieLibrary") as
      | Pick<LearningLibraryApi, "open" | "shelf" | "state" | "closeReader">
      | undefined);

  const win = target as unknown as Window;
  type ThemeWatch = {
    watch: (root: Element, options: MutationObserverInit) => void;
    disconnect: () => void;
  };
  const createDomObserver = (fn: () => void): ThemeWatch | undefined =>
    (
      target.Pinkie as
        | { domWatch?: { createObserver?: (cb: () => void) => ThemeWatch } }
        | undefined
    )?.domWatch?.createObserver?.(fn);
  const onToast = (message: string): void => {
    const toast = Reflect.get(target, LEGACY_TOAST);
    if (typeof toast === "function") {
      (toast as (text: string) => void)(message);
      return;
    }
    if (typeof CustomEvent !== "undefined") {
      win.dispatchEvent?.(new CustomEvent("laolao:toast", { detail: { message } }));
    }
  };
  const kit = createDeskKit({ document: doc });
  // Built after the controller (split reads desk() while constructing); the controller's
  // callbacks only run later, from user actions, and tolerate the not-yet-built case.
  let split: DeskSplitController | null = null;
  let chat: DeskChatController | null = null;

  const motion = overrides.motion ?? deskMotion(win, doc);
  const controller = createStudyDeskController({
    motion,
    lessonFor: (ctx) => lesson.forContext(ctx),
    gwRequest,
    deskKit: () => kit,
    onApplyNightTheme: syncNightMode,
    onQuizNotes: async (notes) => {
      const api = learningNotes();
      if (typeof api?.quiz !== "function") {
        throw new Error("聊天舞台还在连接，稍后再试");
      }
      await api.quiz(notes);
    },
    onRetryAttempt: async (attempt) => {
      const api = learningNotes();
      if (typeof api?.retry !== "function") {
        throw new Error("聊天舞台还在连接，稍后再试");
      }
      await api.retry(attempt);
    },
    onAttachCorrection: (card, attemptId, correct) => {
      learningNotes()?.correction?.(card, attemptId, correct);
    },
    onOpenLibrary: async (bookId, anchor) => {
      const library = learningLibrary();
      if (typeof library?.open !== "function") {
        throw new Error("书架还在连接，稍后再试");
      }
      const location = Number(anchor?.location);
      await library.open(bookId, {
        ...(Number.isInteger(location) && location > 0 ? { location } : {}),
        ...(anchor?.quote ? { quote: anchor.quote } : {}),
      });
    },
    onCloseDeskReader(host) {
      const library = learningLibrary();
      if (library?.state?.deskHost === host) library.closeReader();
    },
    onMountLibraryShelf() {
      const library = learningLibrary();
      if (!library?.shelf) return Promise.reject(new Error("书架正在连接"));
      return library.shelf();
    },
    mountInline(card, host) {
      type Inline = { mount?: (card: unknown, host: HTMLElement) => void };
      const inline =
        (target.Pinkie as { learning?: { inline?: Inline } } | undefined)?.learning?.inline ??
        (target.__pinkieLearningInline as Inline | undefined);
      if (!inline?.mount) throw Error("互动卡片组件正在连接，请稍后重试");
      inline.mount(card, host);
    },
    onSendDeskChat: (text) => chat?.send(text) ?? Promise.resolve(undefined),
    onOpenSplit: () => split?.open(),
    onRevealOrigin: (origin) => {
      chat?.reveal(origin);
    },
    onToast,
    createDomObserver,
    document: doc,
    window: win,
    hasGameLayer: () => Boolean(Reflect.get(target, "__pinkieGame")),
    ...overrides,
  });

  const deskSplit = createDeskSplitController({
    desk: () => controller,
    document: doc,
    window: win,
  });
  split = deskSplit;
  const conversation = createDeskConversationController({
    desk: () => controller,
    isSplitOpen: () => deskSplit.isOpen(),
    openSplit: () => deskSplit.open(),
    closeSplit: () => deskSplit.close(),
    document: doc,
    window: win,
  });
  const deskChat = createDeskChatController({
    kit: () => kit,
    desk: () => controller,
    conversation: () => conversation,
    openSplit: () => deskSplit.open(),
    document: doc,
    window: win,
  });
  chat = deskChat;
  const reward = createRewardController({
    getStickerSrc: controller.sticker,
    getMotion: () => ({ reduced: controller.motion?.reduced }),
  });
  const releaseGameHost = bindGameHost(target, controller, doc, {
    conversation,
    chat: deskChat,
    reward,
  });
  const lesson = installLessonView(controller, {
    async renderMath(nodes) {
      const katex = await loadKatex();
      for (const node of nodes)
        if (node.isConnected)
          katex.render(node.dataset.tex ?? "", node, {
            displayMode: true,
            throwOnError: false,
            strict: "ignore",
            trust: false,
            output: "htmlAndMathml",
          });
    },
    window: win,
    chat: () => ({
      active: deskChat.active,
      open: deskChat.open,
      messageColumn: () => deskChat.messageColumn() ?? null,
      lessonHost: () => {
        const host = deskChat.lessonHost();
        return host instanceof HTMLElement ? host : null;
      },
    }),
  });

  const pinkie = target.Pinkie as { learning?: Record<string, unknown> } | undefined;
  if (
    pinkie &&
    typeof pinkie === "object" &&
    pinkie.learning === undefined &&
    Object.isExtensible(pinkie)
  ) {
    pinkie.learning = {};
  }
  const namespace = pinkie?.learning;
  const desk = {
    ...nativeGameHost(target),
    motion,
    reward,
    split: deskSplit,
    chat: deskChat,
    conversation,
    get lesson() {
      return controller.activeLesson?.();
    },
    kit,
  };
  if (
    namespace &&
    typeof namespace === "object" &&
    !("desk" in namespace) &&
    Object.isExtensible(namespace)
  ) {
    namespace.desk = desk;
  }

  let themeWatch: ThemeWatch | undefined;
  let disposed = false;
  const teardown = (): void => {
    if (disposed) {
      return;
    }
    disposed = true;
    live.delete(target);
    if (namespace?.desk === desk) {
      delete namespace.desk;
    }
    themeWatch?.disconnect();
    releaseGameHost();
    reward.dispose();
    doc.removeEventListener("DOMContentLoaded", onReady);
    lesson.dispose();
    deskChat.destroy();
    conversation.destroy();
    deskSplit.destroy();
    controller.destroy();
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
    themeWatch = createDomObserver(() => controller.syncTheme());
    themeWatch?.watch(doc.documentElement, {
      attributes: true,
      attributeFilter: ["data-pinkie-night", "data-theme-mode"],
    });
    controller.reconcile();
    deskSplit.addButton();
    conversation.sync();
  };
  const boot: StudyDeskBoot = {
    controller,
    split: deskSplit,
    chat: deskChat,
    dispose: teardown,
  };
  live.set(target, boot);
  if (doc.readyState === "loading") {
    doc.addEventListener("DOMContentLoaded", onReady, { once: true });
  } else {
    onReady();
  }
  return disposed ? null : boot;
}
