/**
 * K6: native boot for the study-game exam hall (study-desk view `gameexam`),
 * replacing `ui/injections/laolao-game-exam.js` (+ `.css`).
 *
 * The hall itself is the K6-22b port in `lib/study-game-modes/exam.ts`; this
 * file only wires it to the page:
 *
 * - Published under the injection's existing name `window.__pinkieGameExam`
 *   (`{ tts, bossSettle, report }`, as before) — no new global name. The
 *   bridge is a getter whose setter ignores writes (#432). cle-core's module runs
 *   before the deferred legacy scripts, so the injection's first-line
 *   `if (window.__pinkieGameExam) return` guard makes it step aside. If
 *   something already owns the name, this stays inert.
 * - The study desk, game host and FX engine are read live from the names the
 *   other (still injected) study-desk pieces publish — `__pinkieStudyDesk`,
 *   `__pinkieGame`, `__pinkieGameFx` — and never written. Those appear only
 *   after laolao-quiet activates the legacy scripts at DOMContentLoaded, so the
 *   view is registered with the injection's own retry (every 150 ms, give up
 *   after 20 s); no DOM observer.
 * - The native N10 desk host (#532) publishes no global; once it owns the desk,
 *   it passes itself in through `options.desk` instead.
 */
import { nativeGameHost } from "../../lib/study-desk/game-host.ts";
import { createExamMode, type ExamModeDeps } from "../../lib/study-game-modes/exam.ts";
import type {
  StudyDeskHost,
  StudyGameFxHost,
  StudyGameHost,
} from "../../lib/study-game-modes/types.ts";

const BRIDGE = "__pinkieGameExam";
const DESK = "__pinkieStudyDesk";
const GAME = "__pinkieGame";
const FX = "__pinkieGameFx";
export const GAME_EXAM_RETRY_MS = 150;
export const GAME_EXAM_RETRY_LIMIT_MS = 20_000;

type ExamMode = ReturnType<typeof createExamMode>;

/** What the injection published, frozen. */
export type GameExamBridge = Readonly<Pick<ExamMode, "tts" | "bossSettle" | "report">>;

export type GameExamTarget = {
  document?: Document;
  [key: string]: unknown;
};

export type GameExamBootOptions = {
  /** Mode factory (tests). Defaults to {@link createExamMode}. */
  create?: (deps: ExamModeDeps) => ExamMode;
  /** Desk host to register with; defaults to the live `window.__pinkieStudyDesk`. */
  desk?: () => StudyDeskHost | null;
};

export interface GameExamBoot {
  bridge: GameExamBridge;
  /** True once the `gameexam` view is registered with the desk. */
  registered: () => boolean;
  /** Stops the registration retry. */
  dispose: () => void;
}

/**
 * Publish `window.__pinkieGameExam` and register the `gameexam` view. Returns
 * null (and changes nothing) when there is no document or the name is taken.
 */
export function installGameExam(
  target: GameExamTarget = globalThis as unknown as GameExamTarget,
  options: GameExamBootOptions = {},
): GameExamBoot | null {
  const doc = target.document;
  if (!doc || Object.hasOwn(target, BRIDGE)) {
    return null;
  }
  const live = <T>(key: string): T | null => (target[key] as T | undefined) ?? null;
  const desk = options.desk ?? (() => nativeGameHost(target) ?? live<StudyDeskHost>(DESK));
  const create = options.create ?? createExamMode;
  // Getters, so each use sees whatever the other study-desk pieces have published by then.
  const mode = create({
    get desk() {
      return desk();
    },
    get game() {
      return live<StudyGameHost>(GAME);
    },
    get fx() {
      return live<StudyGameFxHost>(FX);
    },
    document: doc,
  });
  const bridge: GameExamBridge = Object.freeze({
    tts: mode.tts,
    bossSettle: mode.bossSettle,
    report: mode.report,
  });
  Object.defineProperty(target, BRIDGE, {
    configurable: false,
    enumerable: true,
    get: () => bridge,
    // Late `window.__pinkieGameExam = …` writes from the injection are ignored (#432).
    set: () => {},
  });

  let registered = mode.register();
  let retry: ReturnType<typeof setInterval> | undefined;
  let giveUp: ReturnType<typeof setTimeout> | undefined;
  const stop = (): void => {
    clearInterval(retry);
    clearTimeout(giveUp);
    retry = giveUp = undefined;
  };
  if (!registered) {
    retry = setInterval(() => {
      if (mode.register()) {
        registered = true;
        stop();
      }
    }, GAME_EXAM_RETRY_MS);
    giveUp = setTimeout(stop, GAME_EXAM_RETRY_LIMIT_MS);
  }
  return { bridge, registered: () => registered, dispose: stop };
}
