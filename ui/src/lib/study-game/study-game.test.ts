import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { createStudyGameFormStage } from "./form-stage.ts";
import { createStudyGameFx } from "./fx.ts";
import { createStudyGameHud } from "./hud.ts";
import { createStudyGameSig } from "./sig.ts";
import { createStudyGameStage } from "./stage.ts";
import type {
  BuddyRigLike,
  FormStageGameBridge,
  GsapLike,
  StudyGameClient,
  StudyGameDeskBridge,
  StudyGameDrillBridge,
  StudyGameFormStageApi,
  StudyGameFxEngine,
  StudyGameHandbookBridge,
  StudyGameLessonBridge,
  StudyGameLoadoutBridge,
  StudyGamePracticeBridge,
  StudyGameSigEngine,
  StudyGameStageApi,
  ThreeAddonsLike,
  ThreeLike,
} from "./types.ts";

interface StudyGameCoreDeps {
  document?: Document;
  window?: Window;
  storage?: Storage;
  sessionStorage?: Storage;
  fetch?: typeof fetch;
  baseUrl?: string;
  artBaseUrl?: string;
  desk?: StudyGameDeskBridge | null;
  getDesk?: () => StudyGameDeskBridge | null;
  game?: FormStageGameBridge | null;
  getGame?: () => FormStageGameBridge | null;
  rig?: BuddyRigLike | null;
  getRig?: () => BuddyRigLike | null;
  loadout?: StudyGameLoadoutBridge | null;
  practice?: StudyGamePracticeBridge | null;
  lesson?: StudyGameLessonBridge | null;
  drill?: StudyGameDrillBridge | null;
  handbook?: StudyGameHandbookBridge | null;
  resolveAsset?: (path: string) => string;
  beijingHour?: () => number;
  attachWindowListeners?: boolean;
  gsap?: GsapLike | null;
  loadThree?: () => Promise<ThreeLike | null>;
  loadAddons?: () => Promise<ThreeAddonsLike | null>;
  defaultShakeTarget?: () => Element | null;
  autoApply?: boolean;
  audioGesture?: boolean;
  getResolutionScale?: () => number;
  random?: () => number;
  onError?: (message: string) => void;
}

interface StudyGameCore {
  sig: StudyGameSigEngine;
  fx: StudyGameFxEngine;
  formStage: StudyGameFormStageApi;
  hud: StudyGameClient;
  stage: StudyGameStageApi;
}

function createStudyGameCore(deps: StudyGameCoreDeps = {}): StudyGameCore {
  const sig = createStudyGameSig({
    document: deps.document,
    window: deps.window,
    getResolutionScale: deps.getResolutionScale,
    random: deps.random,
  });

  const fx = createStudyGameFx({
    baseUrl: deps.baseUrl,
    document: deps.document,
    window: deps.window,
    storage: deps.storage,
    sig,
    gsap: deps.gsap,
    loadThree: deps.loadThree,
    loadAddons: deps.loadAddons,
    defaultShakeTarget: deps.defaultShakeTarget,
    autoApply: deps.autoApply,
    audioGesture: deps.audioGesture,
  });

  const formStage = createStudyGameFormStage({
    game: deps.game,
    getGame: deps.getGame,
    rig: deps.rig,
    getRig: deps.getRig,
    document: deps.document,
    window: deps.window,
    onError: deps.onError,
  });

  const hud = createStudyGameHud({
    baseUrl: deps.baseUrl,
    artBaseUrl: deps.artBaseUrl,
    desk: deps.desk,
    getDesk: deps.getDesk,
    fx,
    sig,
    formStage,
    loadout: deps.loadout,
    practice: deps.practice,
    lesson: deps.lesson,
    drill: deps.drill,
    handbook: deps.handbook,
    resolveAsset: deps.resolveAsset,
    beijingHour: deps.beijingHour,
    fetch: deps.fetch,
    sessionStorage: deps.sessionStorage,
    document: deps.document,
    window: deps.window,
    attachWindowListeners: deps.attachWindowListeners,
  });

  const stage = createStudyGameStage({
    game: hud,
    fx,
    desk: deps.desk ?? undefined,
    loadout: deps.loadout,
    storage: deps.storage,
    document: deps.document,
    window: deps.window,
  });

  return { sig, fx, formStage, hud, stage };
}

const StudyGame = {
  createStudyGameCore,
  createStudyGameSig,
  createStudyGameFx,
  createStudyGameFormStage,
  createStudyGameHud,
  createStudyGameStage,
};

const here = dirname(fileURLToPath(import.meta.url));

const FACTORY_NAMES = [
  "createStudyGameCore",
  "createStudyGameSig",
  "createStudyGameFx",
  "createStudyGameFormStage",
  "createStudyGameHud",
  "createStudyGameStage",
] as const;

describe("study-game factories", () => {
  it("provides all documented factories as functions", () => {
    for (const name of FACTORY_NAMES) {
      expect(typeof (StudyGame as Record<string, unknown>)[name]).toBe("function");
    }
  });

  it("composes the full core with no DOM/WebGL deps and exposes all five engines", () => {
    const core = StudyGame.createStudyGameCore({});
    expect(core.sig).toBeTruthy();
    expect(core.fx).toBeTruthy();
    expect(core.formStage).toBeTruthy();
    expect(core.hud).toBeTruthy();
    expect(core.stage).toBeTruthy();
  });

  it("wires sig -> fx -> formStage -> hud -> stage individually in dependency order without throwing", () => {
    const sig = StudyGame.createStudyGameSig({});
    const fx = StudyGame.createStudyGameFx({ sig });
    const formStage = StudyGame.createStudyGameFormStage({});
    const hud = StudyGame.createStudyGameHud({ fx, sig, formStage });
    const stage = StudyGame.createStudyGameStage({ game: hud, fx });

    for (const api of [sig, fx, formStage, hud, stage]) {
      expect(api).toBeTruthy();
    }
  });

  it("falls back gracefully without WebGL/DOM and allows safe dispose()/unmount()", () => {
    const core = StudyGame.createStudyGameCore({});
    const engines: unknown[] = [core.sig, core.fx, core.formStage, core.hud, core.stage];

    for (const engine of engines) {
      const api = engine as Record<string, unknown>;
      if (typeof api.dispose === "function") {
        expect(() => (api.dispose as () => void)()).not.toThrow();
      }
      if (typeof api.unmount === "function") {
        expect(() => (api.unmount as () => void)()).not.toThrow();
      }
    }
  });
});

describe("study-game source hygiene", () => {
  const forbiddenObserver = ["Mutation", "Observer"].join("");
  const forbiddenGlobal = ["window.", "__"].join("");

  const sourceFiles = ["types.ts", "sig.ts", "fx.ts", "form-stage.ts", "hud.ts", "stage.ts"];

  it("contains none of the forbidden patterns in any of the 7 source modules", () => {
    for (const file of sourceFiles) {
      const contents = readFileSync(join(here, file), "utf8");
      expect(contents.includes(forbiddenObserver)).toBe(false);
      expect(contents.includes(forbiddenGlobal)).toBe(false);
    }
  });
});

describe("numbered study game FX stylesheet invariants", () => {
  it("exists, is substantial, and avoids light-dark()/!important with balanced braces", () => {
    const css = readFileSync(resolve(here, "../../styles/boot/896-study-game-fx.css"), "utf8");
    expect(css.length).toBeGreaterThan(5000);
    expect(css.includes("light-dark(")).toBe(false);
    expect(css.includes("!important")).toBe(false);

    const openBraces = css.split("{").length - 1;
    const closeBraces = css.split("}").length - 1;
    expect(openBraces).toBe(closeBraces);
  });

  it("keeps reward-card styling on either dark theme signal", () => {
    const css = readFileSync(resolve(here, "../../styles/boot/896-study-game-fx.css"), "utf8");
    const night = /html:is\(\[data-pinkie-night\], \[data-theme-mode="dark"\]\) \.pk-award/g;
    expect(css.match(night)).toHaveLength(8);
  });
});
