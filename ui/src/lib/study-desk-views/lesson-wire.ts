/**
 * N15 study-desk lesson wiring: attaches the pure `createLessonController`
 * (lesson.ts) to the native Study Desk host.
 *
 * Replaces the tail of legacy `laolao-study-desk-lesson.js`:
 * - registers the "learn" stage mode,
 * - keeps one lesson controller per pane,
 * - re-syncs / places / disposes them from host events.
 *
 * Publishes NO `window.*` global and has no module-load side effects; the
 * caller owns the returned `dispose`.
 */
import type { StudyDeskController } from "../study-desk/study-desk.ts";
import type { StudyDeskViewContext } from "../study-desk/types.ts";
import {
  createLessonController,
  type LessonController,
  type LessonDeskAdapter,
  type LessonDeskChatAdapter,
} from "./lesson.js";

const SYNC_EVENTS = [
  "pinkie:desk-changed",
  "pinkie:study-desk-view",
  "pinkie:study-desk-mounted",
  "pinkie:study-desk-focus",
  "pinkie:learning-state",
  "pinkie:desk-conversation-ready",
  "pinkie:desk-chat-ready",
  "pinkie:session-selected",
] as const;
const PLACE_EVENT = "pinkie:desk-lesson-host";
const DISPOSE_EVENT = "pinkie:study-desk-unmount";

export interface LessonWireOptions {
  /** Shared chat adapter (desk-chat `active/messageColumn/lessonHost`). */
  chat?: () => LessonDeskChatAdapter | undefined;
  renderMath?: LessonDeskAdapter["renderMath"];
  window?: Window;
}

export interface LessonWire {
  /** Lesson controller bound to the given view context (one per pane state). */
  forContext: (ctx: StudyDeskViewContext) => LessonController;
  dispose: () => void;
}

export function installLessonView(
  desk: StudyDeskController,
  options: LessonWireOptions = {},
): LessonWire {
  const win = options.window ?? window;
  const doc = win.document;
  const instances = new Map<object, LessonController>();

  const adapterFor = (ctx: StudyDeskViewContext): LessonDeskAdapter => {
    const state = ctx.pane?.state ?? ctx.local?.() ?? {};
    return {
      icon: (name, opts) => {
        const node = ctx.icon?.(name, opts);
        if (node instanceof HTMLElement) {
          return node;
        }
        const holder = doc.createElement("span");
        if (node) {
          holder.append(node);
        }
        return holder;
      },
      sticker: ctx.sticker,
      local: () => state,
      sessionKey: () => (typeof ctx.sessionKey === "function" ? ctx.sessionKey() : ctx.sessionKey),
      request: ctx.request,
      go: ctx.go,
      back: desk.back,
      backView: desk.backView,
      backName: desk.backName,
      refresh: desk.refresh,
      switchStageMode: desk.switchStageMode,
      askBiqi: desk.askBiqi,
      startSet: (opts) =>
        void ctx.startSet?.({
          chapter: opts.chapter ?? "",
          item: opts.item ?? 0,
          size: opts.size,
        }),
      claimHeavy: (kind) => desk.claimHeavy(kind),
      motion: {
        splitIn: (node) => {
          if (node instanceof HTMLElement) {
            ctx.motion?.splitIn?.(node);
          }
        },
      },
      get chat() {
        return options.chat?.();
      },
      renderMath: options.renderMath,
    };
  };

  const forContext = (ctx: StudyDeskViewContext): LessonController => {
    const key = ctx.pane?.state ?? ctx;
    let instance = instances.get(key);
    if (!instance) {
      instance = createLessonController(adapterFor(ctx));
      instances.set(key, instance);
    }
    return instance;
  };

  desk.registerStageMode("learn", {
    title: "讲",
    mount(host, ctx) {
      const lesson = forContext(ctx);
      lesson.mount(host);
      return { unmount: () => lesson.unmount(), pause: () => lesson.pause() };
    },
  });

  const each = (run: (c: LessonController) => void): void => {
    for (const c of instances.values()) {
      run(c);
    }
  };
  const onMessages = () => each((c) => c.notifyMessagesChanged());
  let activityId: string | null = null;
  const onSync = (event: Event): void => {
    // Background learning snapshots can repeat without a lesson transition.
    if (event.type === "pinkie:learning-state" && event instanceof CustomEvent && event.detail) {
      const next = event.detail.current?.id ?? null;
      if (next === activityId) return;
      activityId = next;
    }
    each((c) => c.sync());
  };
  const onPlace = (): void => each((c) => c.place());
  const disposeAll = (): void => {
    each((c) => c.dispose());
    instances.clear();
  };
  const onDispose = (): void => disposeAll();
  const onPageHide = (e: Event): void => {
    if (!(e as PageTransitionEvent).persisted) {
      disposeAll();
    }
  };
  const onVisibility = (): void => each((c) => (doc.hidden ? c.pause() : c.sync()));

  for (const name of SYNC_EVENTS) {
    win.addEventListener(name, onSync);
  }
  win.addEventListener("pinkie:desk-conversation-rendered", onMessages);
  win.addEventListener(PLACE_EVENT, onPlace);
  win.addEventListener(DISPOSE_EVENT, onDispose);
  win.addEventListener("pagehide", onPageHide);
  doc.addEventListener("visibilitychange", onVisibility);

  return {
    forContext,
    dispose() {
      for (const name of SYNC_EVENTS) {
        win.removeEventListener(name, onSync);
      }
      win.removeEventListener("pinkie:desk-conversation-rendered", onMessages);
      win.removeEventListener(PLACE_EVENT, onPlace);
      win.removeEventListener(DISPOSE_EVENT, onDispose);
      win.removeEventListener("pagehide", onPageHide);
      doc.removeEventListener("visibilitychange", onVisibility);
      disposeAll();
    },
  };
}
