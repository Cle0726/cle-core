import {
  createPracticeView,
  type PracticeMemoryRenderer,
  type PracticeViewApi,
} from "./practice-view.ts";
/**
 * K6 learning-practice boot: native replacement for super-pinkie
 * `ui/injections/laolao-learning-practice.js` (+ `.css`).
 *
 * The injection exposed two things: the practice card renderer that the learning
 * cards call (`render` / `cleanup`, now `practice-view.ts`, ported section by section)
 * and the 「练习与实验」 dialog (`open`, the existing `practice.ts` controller from #72).
 * This boot wires both to the page:
 * - gateway: `__laolaoSidebar.gwRequest` read on every call (never written), 22 s timeout,
 *   rejecting with 「学习服务正在连接」 like the injection;
 * - the dialog mounts a picked card through `Pinkie.learning.inline.mount`, falling back to
 *   the legacy `__pinkieLearningInline.mount` (「题卡组件尚未就绪」 when neither is there);
 * - pointer-memory frames go to `Pinkie.learning.devices`, falling back to the legacy
 *   `__pinkieLearningDevices`.
 *
 * Publishes `Pinkie.learning.practice` (`render`, `cleanup`, `open`, `wordCount`).
 * `window.__pinkieLearningPractice` is only read, never written: when it is already there
 * (or the slot is taken) this boot is inert.
 * Page styles live in `styles/learning-practice.css` (imported from styles.css).
 */
import { countEnglishWords, createLearningPracticeDialog } from "./practice.ts";

type AnyRecord = Record<string, unknown>;
type Request = (
  method: string,
  params?: Record<string, unknown>,
  timeoutMs?: number,
) => Promise<unknown>;

export type LearningPracticeBridge = PracticeViewApi & {
  open: (sessionKey: string) => Promise<void>;
  wordCount: (value: string) => number;
  dispose: () => void;
};

type LearningPracticeTarget = AnyRecord & {
  document?: Document;
  setTimeout?: (fn: () => void, ms: number) => unknown;
  clearTimeout?: (handle: unknown) => void;
};

const LEGACY_KEY = "__pinkieLearningPractice";
const LEGACY_INLINE_KEY = "__pinkieLearningInline";
const LEGACY_DEVICES_KEY = "__pinkieLearningDevices";
const SIDEBAR_KEY = "__laolaoSidebar";
const RPC_TIMEOUT_MS = 22_000;

function asObject(value: unknown): AnyRecord | null | undefined {
  if (value === undefined) {
    return undefined;
  }
  return value !== null && (typeof value === "object" || typeof value === "function")
    ? (value as AnyRecord)
    : null;
}

/** Installs the learning-practice bridge. Returns it, or null (no document / legacy owns it). */
export function installLearningPractice(
  target: LearningPracticeTarget = globalThis as unknown as LearningPracticeTarget,
): LearningPracticeBridge | null {
  const doc = target.document;
  if (!doc) {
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
  if (learningIn && Object.hasOwn(learningIn, "practice")) {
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

  const sibling = (key: string, legacyKey: string): AnyRecord | undefined =>
    asObject(learning[key]) ?? asObject(target[legacyKey]) ?? undefined;
  const rpc = <T>(method: string, params?: Record<string, unknown>): Promise<T> => {
    const request = asObject(target[SIDEBAR_KEY])?.gwRequest;
    const pending =
      typeof request === "function"
        ? (request as Request)(method, params, RPC_TIMEOUT_MS)
        : undefined;
    return (pending || Promise.reject(new Error("学习服务正在连接"))) as Promise<T>;
  };
  const dialog = createLearningPracticeDialog({
    document: doc,
    rpc,
    mountInline: (payload, slot) => {
      const mount = sibling("inline", LEGACY_INLINE_KEY)?.mount;
      if (typeof mount !== "function") {
        throw new Error("题卡组件尚未就绪");
      }
      (mount as (payload: unknown, slot: HTMLElement) => void)(payload, slot);
    },
  });
  const view = createPracticeView({
    document: doc,
    now: () => Date.now(),
    setTimeout: (fn, ms) =>
      (target.setTimeout ?? globalThis.setTimeout).call(target, fn, ms) as unknown,
    clearTimeout: (handle) =>
      (target.clearTimeout ?? globalThis.clearTimeout).call(
        target,
        handle as ReturnType<typeof setTimeout>,
      ),
    devices: () => sibling("devices", LEGACY_DEVICES_KEY) as PracticeMemoryRenderer | undefined,
  });

  const bridge: LearningPracticeBridge = {
    render: view.render,
    cleanup: view.cleanup,
    open: async (sessionKey) => {
      await dialog.open(typeof sessionKey === "string" ? sessionKey : "");
    },
    wordCount: countEnglishWords,
    dispose: () => {
      dialog.close();
      if (learning.practice === bridge) {
        delete learning.practice;
      }
    },
  };
  Object.defineProperty(learning, "practice", {
    value: bridge,
    enumerable: true,
    configurable: true,
  });
  return bridge;
}
