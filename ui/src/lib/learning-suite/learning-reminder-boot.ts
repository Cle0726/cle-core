/**
 * K6 learning-reminder boot: native replacement for super-pinkie
 * `ui/injections/laolao-learning-reminder.js` (the quiet exam countdown line,
 * `#pinkie-learning-reminder`, in the learning chat header).
 *
 * Wires the existing `learning-suite/reminder.ts` controller (#72) to the real
 * page instead of adding a second implementation (the closed #171 did that):
 * - session key: the injection's six sources, read lazily in the same order
 *   (`?session=`, `__pinkieStudyDesk.sessionKey()`, chat panes, app shell
 *   active key, app shell gateway snapshot, active sidebar row); the first
 *   `agent:learning:*` one wins;
 * - gateway: `__pinkieStudyDesk.request || __laolaoSidebar.gwRequest`, read on
 *   every call (never written), rejecting with "gateway not ready" like the
 *   injection when neither is there;
 * - header mounts and the mode / study-desk attributes are watched through the
 *   shared `Pinkie.domWatch.createObserver` with the injection's exact options
 *   (no direct MutationObserver); re-armed on pageshow, dropped on pagehide.
 *
 * Publishes `Pinkie.learning.reminder` (`refresh` as the injection exposed it,
 * plus `reconcile` / `getExams` / `dispose`). `window.__pinkieLearningReminder`
 * is only read, never written: when it is already there (or the slot is taken)
 * this boot is inert, and when the legacy injection loads later
 * (laolao-quiet activates it after this module) the controller yields to it.
 * Page styles live in `styles/learning-reminder.css` (imported from styles.css).
 */
import { nativeGameHost } from "../study-desk/game-host.ts";
import {
  createLearningReminderController,
  type LearningReminderExam,
  type LearningReminderResponse,
} from "./reminder.ts";

type AnyRecord = Record<string, unknown>;
type Request = (
  method: string,
  params?: Record<string, unknown>,
  timeoutMs?: number,
) => Promise<unknown>;
type ObserverLike = {
  observe: (target: Node, options?: MutationObserverInit) => void;
  watch?: (target: Node, options?: MutationObserverInit) => void;
  disconnect: () => void;
};

export type LearningReminderBridge = {
  refresh: () => Promise<void>;
  reconcile: () => void;
  getExams: () => LearningReminderExam[];
  dispose: () => void;
};

type LearningReminderTarget = AnyRecord & { document?: Document };

const LEGACY_KEY = "__pinkieLearningReminder";
const DESK_KEY = "__pinkieStudyDesk";
const SIDEBAR_KEY = "__laolaoSidebar";
const NODE_ID = "pinkie-learning-reminder";
const NO_GATEWAY = "gateway not ready";
const MOUNTS =
  "header.topbar, .topnav-shell__content, .dashboard-header, .chat-pane__header, .pk-workspace-header";

function asObject(value: unknown): AnyRecord | null | undefined {
  if (value === null || value === undefined) {
    return value;
  }
  return typeof value === "object" ? (value as AnyRecord) : null;
}

const learningKey = (value: unknown): string =>
  typeof value === "string" && value.startsWith("agent:learning:") ? value : "";

/** The injection's session-key sources, in its order. */
function* sessionKeyCandidates(target: AnyRecord, doc: Document): Generator<unknown> {
  const href = asObject(target.location)?.href;
  if (typeof href === "string") {
    try {
      yield new URL(href).searchParams.get("session");
    } catch {
      // Not a URL: skip this source.
    }
  }
  const desk = asObject(nativeGameHost(target) ?? target[DESK_KEY]);
  if (typeof desk?.sessionKey === "function") {
    yield (desk.sessionKey as () => unknown).call(desk);
  }
  for (const pane of doc.querySelectorAll("openclaw-chat-pane")) {
    const record = pane as unknown as AnyRecord;
    yield asObject(record.state)?.sessionKey || record.sessionKey;
  }
  const shell = doc.querySelector("openclaw-app-shell") as unknown as AnyRecord | null;
  yield shell?.activeSessionKey;
  yield asObject(asObject(asObject(shell?.context)?.gateway)?.snapshot)?.sessionKey;
  yield doc.querySelector<HTMLElement>(".sidebar-recent-session--active[data-session-key]")?.dataset
    .sessionKey;
}

export type LearningReminderInstallOptions = {
  requireDeskPreview?: boolean;
};

/** Installs the learning-reminder bridge. Returns it, or null (no document / legacy owns it). */
export function installLearningReminder(
  target: LearningReminderTarget = globalThis as unknown as LearningReminderTarget,
  options: LearningReminderInstallOptions = {},
): LearningReminderBridge | null {
  const doc = target.document;
  const win = (typeof target.addEventListener === "function" ? target : doc?.defaultView) as
    | Window
    | null
    | undefined;
  if (!doc || !win) {
    return null;
  }
  if (target[LEGACY_KEY]) {
    return null;
  }
  const pinkieIn = asObject(target.Pinkie);
  if (pinkieIn === null) {
    return null;
  }
  const learningIn = pinkieIn ? asObject(pinkieIn.learning) : undefined;
  if (learningIn === null) {
    return null;
  }
  if (learningIn && Object.hasOwn(learningIn, "reminder")) {
    return null;
  }

  const requireDeskPreview = Boolean(options.requireDeskPreview);
  const legacy = (): boolean => Boolean(target[LEGACY_KEY]);
  const isSuppressed = (): boolean =>
    legacy() ||
    (requireDeskPreview && !doc.documentElement.hasAttribute("data-pinkie-desk-preview"));
  const getSessionKey = (): string => {
    for (const candidate of sessionKeyCandidates(target, doc)) {
      const key = learningKey(candidate);
      if (key) {
        return key;
      }
    }
    return "";
  };
  const request: Request = (method, params, timeoutMs) => {
    const desk = asObject(nativeGameHost(target) ?? target[DESK_KEY]);
    const sidebar = asObject(target[SIDEBAR_KEY]);
    const owner = desk?.request ? desk : sidebar;
    const fn = desk?.request || sidebar?.gwRequest;
    if (typeof fn !== "function") {
      return Promise.reject(new Error(NO_GATEWAY));
    }
    try {
      return Promise.resolve((fn as Request).call(owner, method, params, timeoutMs));
    } catch (error) {
      return Promise.reject(error);
    }
  };

  const controller = createLearningReminderController({
    request: request as (
      method: string,
      params?: Record<string, unknown>,
      timeoutMs?: number,
    ) => Promise<LearningReminderResponse>,
    getSessionKey,
    document: doc,
    window: win,
    isSuppressed,
  });

  const relevant = (records: MutationRecord[]): boolean =>
    records.some(
      (record) =>
        record.type === "attributes" ||
        [...record.addedNodes, ...record.removedNodes].some((node) => {
          if (node.nodeType !== 1) {
            return false;
          }
          const element = node as Element;
          return (
            element.matches(MOUNTS) ||
            element.querySelector(MOUNTS) !== null ||
            // The legacy injection drew its own line: reconcile so this one yields.
            (element.id === NODE_ID && legacy())
          );
        }),
    );
  let observer: ObserverLike | null = null;
  const observe = (): void => {
    if (!observer) {
      const domWatch = asObject(asObject(target.Pinkie)?.domWatch);
      const create = domWatch?.createObserver;
      if (typeof create !== "function") {
        return;
      }
      observer = (create as (callback: MutationCallback) => ObserverLike).call(
        domWatch,
        (records: MutationRecord[]) => {
          if (relevant(records)) {
            controller.queue();
          }
        },
      );
    }
    const rootAttributes = ["data-laolao-mode", "data-pinkie-study-desk"];
    if (requireDeskPreview) {
      rootAttributes.push("data-pinkie-desk-preview");
    }
    observer.observe(doc.documentElement, {
      attributes: true,
      attributeFilter: rootAttributes,
    });
    if (doc.body) {
      observer.watch?.(doc.body, {
        childList: true,
        attributes: true,
        attributeFilter: ["data-laolao-mode-label"],
      });
    }
  };
  const start = (): void => {
    observe();
    controller.queue();
  };
  const onPageHide = (): void => observer?.disconnect();
  win.addEventListener("pagehide", onPageHide);
  win.addEventListener("pageshow", start);

  const pinkie = pinkieIn ?? {};
  if (pinkie !== pinkieIn) {
    target.Pinkie = pinkie;
  }
  const learning = learningIn ?? {};
  if (learning !== learningIn) {
    pinkie.learning = learning;
  }
  const bridge: LearningReminderBridge = {
    refresh: () => controller.refresh(true),
    reconcile: () => controller.reconcile(),
    getExams: () => controller.getExams(),
    dispose: () => {
      doc.removeEventListener("DOMContentLoaded", start);
      win.removeEventListener("pagehide", onPageHide);
      win.removeEventListener("pageshow", start);
      observer?.disconnect();
      observer = null;
      controller.destroy();
      if (learning.reminder === bridge) {
        delete learning.reminder;
      }
    },
  };
  Object.defineProperty(learning, "reminder", {
    value: bridge,
    enumerable: true,
    configurable: true,
  });

  if (doc.readyState === "loading") {
    doc.addEventListener("DOMContentLoaded", start, { once: true });
  } else {
    start();
  }
  return bridge;
}
