import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import * as StudyGame from "./index.ts";

const here = dirname(fileURLToPath(import.meta.url));

const FACTORY_NAMES = [
  "createStudyGameCore",
  "createStudyGameSig",
  "createStudyGameFx",
  "createStudyGameFormStage",
  "createStudyGameHud",
  "createStudyGameStage",
] as const;

describe("study-game barrel exports", () => {
  it("exports all documented factories as functions", () => {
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

  const sourceFiles = [
    "types.ts",
    "sig.ts",
    "fx.ts",
    "form-stage.ts",
    "hud.ts",
    "stage.ts",
    "index.ts",
  ];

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
