/**
 * K6 learning-stage boot: native replacement for super-pinkie
 * `ui/injections/laolao-learning-stage.js` (+ `.css`), the last module of the learning cluster.
 *
 * The controller (`stage-view.ts`) draws the fallback quiz stage above the composer, hides
 * internal learning control turns, adds the composer 「笔记」 button and the 「记笔记」
 * selection action, and owns the notebook entry points. This boot wires it to the page:
 *
 * - gateway: `__laolaoSidebar.gwRequest`, read on every call (never written);
 * - DOM changes: the shared `Pinkie.domWatch` observer (no observer of its own);
 * - selection: `Pinkie.selectionActions` (the legacy registry global is only read);
 * - inline cards: `Pinkie.learning.inline`, else the legacy global (read only);
 * - study desk / reward / library / study conversation / desk chat: no native module yet, so
 *   their legacy globals are read on every call, never written.
 *
 * Publishes `Pinkie.learning.stage` (`current`, `render`, `dispose`) and
 * `Pinkie.learning.notes` (`open` / `close` / `quiz` / `retry` / `correction`, as the injection
 * exposed them on `__pinkieLearningNotes`). That global is never written here.
 *
 * Coexistence with the legacy file: super-pinkie `ui/injections/laolao-learning-stage.js` has no
 * guard on main yet; the paired super-pinkie PR (win/kx9-learning-stage-legacy-yield) adds one
 * line at its top: when `Pinkie.learning.notes` exists it aliases `__pinkieLearningNotes` to that
 * very object (for the study-desk injections that still read it) and returns. Until that lands,
 * the legacy injection wins: if its own notes global is already there this boot is inert, and it
 * steps aside when that global turns up before the page finished loading. The alias to our own
 * `notes` object is not a takeover (`legacyOwns`).
 * Page styles live in `styles/learning-stage.css` (imported from styles.css).
 */
import { nativeGameHost } from "../study-desk/game-host.ts";
import { createLearningStage, type LearningNotesApi, type StageRemote } from "./stage-view.ts";

type AnyRecord = Record<string, unknown>;

export type LearningStageBridge = {
  current: () => StageRemote | null;
  render: (remote: StageRemote | null) => void;
  dispose: () => void;
};

type LearningStageTarget = AnyRecord & {
  document?: Document;
  addEventListener?: Window["addEventListener"];
  removeEventListener?: Window["removeEventListener"];
  dispatchEvent?: Window["dispatchEvent"];
  location?: Location;
  crypto?: { randomUUID?: () => string };
  setTimeout?: (fn: () => void, ms: number) => unknown;
  clearTimeout?: (handle: unknown) => void;
};

const LEGACY_KEY = "__pinkieLearningNotes";
const LEGACY = {
  sidebar: "__laolaoSidebar",
  inline: "__pinkieLearningInline",
  library: "__pinkieLibrary",
  selection: "__pinkieSelectionActions",
  studyDesk: "__pinkieStudyDesk",
  reward: "__pinkieDeskReward",
  conversation: "__pinkieStudyConversation",
  deskChat: "__pinkieDeskChat",
} as const;

function asObject(value: unknown): AnyRecord | null | undefined {
  if (value === undefined) {
    return undefined;
  }
  return value !== null && (typeof value === "object" || typeof value === "function")
    ? (value as AnyRecord)
    : null;
}

/** Installs the learning stage. Returns the bridge, or null (no document / legacy owns it). */
export function installLearningStage(
  target: LearningStageTarget = globalThis as unknown as LearningStageTarget,
): LearningStageBridge | null {
  const doc = target.document;
  if (!doc || typeof target.addEventListener !== "function") {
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
  if (learningIn && (Object.hasOwn(learningIn, "stage") || Object.hasOwn(learningIn, "notes"))) {
    return null;
  }
  // A frozen namespace cannot take the API: stay inert instead of throwing at boot.
  if (
    (pinkieIn && !learningIn && !Object.isExtensible(pinkieIn)) ||
    (learningIn && !Object.isExtensible(learningIn))
  ) {
    return null;
  }
  const pinkie = pinkieIn ?? {};
  if (pinkie !== pinkieIn) {
    target.Pinkie = pinkie;
  }
  const learning = learningIn ?? {};
  if (learning !== learningIn) {
    pinkie.learning = learning;
  }

  const native = (key: string): AnyRecord | undefined =>
    asObject(asObject(target.Pinkie)?.[key]) || undefined;
  const legacy = (key: keyof typeof LEGACY): AnyRecord | undefined =>
    asObject(target[LEGACY[key]]) || undefined;
  const setTimer = (target.setTimeout ?? globalThis.setTimeout) as (
    fn: () => void,
    ms: number,
  ) => unknown;
  const clearTimer = (target.clearTimeout ?? globalThis.clearTimeout) as (handle: unknown) => void;

  const controller = createLearningStage({
    document: doc,
    window: target as unknown as Window,
    request: () => {
      const request = legacy("sidebar")?.gwRequest;
      return typeof request === "function"
        ? (request as (method: string, params?: unknown, timeoutMs?: number) => Promise<unknown>)
        : undefined;
    },
    uid: () =>
      target.crypto?.randomUUID
        ? target.crypto.randomUUID()
        : `learning-${Date.now()}-${Math.random().toString(16).slice(2)}`,
    now: () => Date.now(),
    setTimeout: (fn, ms) => setTimer.call(target, fn, ms),
    clearTimeout: (handle) => clearTimer.call(target, handle),
    createDomObserver: (callback) => {
      const create = native("domWatch")?.createObserver;
      return typeof create === "function"
        ? ((create as (cb: MutationCallback) => unknown)(callback) as ReturnType<
            Parameters<typeof createLearningStage>[0]["createDomObserver"]
          >)
        : null;
    },
    studyDesk: () => {
      const desk = nativeGameHost(target);
      if (!desk) {
        return legacy("studyDesk") as never;
      }
      return {
        go: desk.go,
        sticker: desk.sticker,
        icon: (name, opts) =>
          desk.icon(name, typeof opts === "object" && opts ? { ...opts } : undefined) || null,
      };
    },
    deskReward: () => {
      const reward = nativeGameHost(target)?.services?.reward;
      if (!reward) return legacy("reward") as never;
      return {
        sound(kind) {
          if (kind === "right" || kind === "wrong") reward.sound(kind);
        },
        sticker(host, kind) {
          if (host instanceof HTMLElement) void reward.sticker(host, kind);
        },
      };
    },
    studyConversation: () =>
      nativeGameHost(target)?.services?.conversation ?? (legacy("conversation") as never),
    deskChat: () => nativeGameHost(target)?.services?.chat ?? (legacy("deskChat") as never),
    library: () => (asObject(asObject(native("learning"))?.library) || legacy("library")) as never,
    inline: () => (asObject(asObject(native("learning"))?.inline) || legacy("inline")) as never,
    selectionActions: () => {
      // The native registry remains published but ignores registrations if the
      // product toolbar was installed first.
      const registry = native("selectionActions");
      if (
        !registry ||
        (typeof registry.isLegacyActive === "function" && registry.isLegacyActive())
      ) {
        return legacy("selection") as never;
      }
      return registry as never;
    },
  });

  const notes: LearningNotesApi = Object.freeze({ ...controller.notes });
  let disposed = false;
  // The guarded legacy file may alias its global to this very object: that is not a takeover.
  const legacyOwns = (): boolean => Boolean(target[LEGACY_KEY]) && target[LEGACY_KEY] !== notes;
  const begin = (): void => {
    doc.removeEventListener("DOMContentLoaded", begin);
    target.removeEventListener?.("load", begin);
    if (disposed) {
      return;
    }
    if (legacyOwns()) {
      bridge.dispose();
      return;
    }
    controller.start();
  };
  const bridge: LearningStageBridge = {
    current: () => controller.current(),
    render: (remote) => controller.render(remote),
    dispose: () => {
      if (disposed) {
        return;
      }
      disposed = true;
      doc.removeEventListener("DOMContentLoaded", begin);
      target.removeEventListener?.("load", begin);
      controller.stop();
      if (learning.stage === bridge) {
        delete learning.stage;
      }
      if (learning.notes === notes) {
        delete learning.notes;
      }
    },
  };
  for (const [key, value] of [
    ["stage", bridge],
    ["notes", notes],
  ] as const) {
    Object.defineProperty(learning, key, {
      value,
      enumerable: true,
      configurable: true,
      writable: true,
    });
  }
  if (doc.readyState === "complete") {
    begin();
  } else {
    doc.addEventListener("DOMContentLoaded", begin);
    target.addEventListener("load", begin);
  }
  return bridge;
}
