/* @vitest-environment jsdom */

// K6 game-practice boot: native replacement for laolao-game-practice.js.
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { PracticeModeDeps } from "../../lib/study-game-modes/practice.ts";
import type { StudyDeskViewDef } from "../../lib/study-game-modes/types.ts";
import {
  GAME_PRACTICE_RETRY_LIMIT_MS,
  GAME_PRACTICE_RETRY_MS,
  installGamePractice,
  type GamePracticeBoot,
  type GamePracticeTarget,
} from "./game-practice-boot.ts";

const BRIDGE = "__pinkieGamePractice";
const DESK = "__pinkieStudyDesk";
const LAZY = ["__pinkieGame", "__pinkieGameFx", "__pinkieGameStage", "__pinkieLoadout"];
const here = dirname(fileURLToPath(import.meta.url));
const styles = resolve(here, "../../styles");

function makeDesk() {
  const views = new Map<string, StudyDeskViewDef>();
  return {
    views,
    registerView: vi.fn((id: string, def: StudyDeskViewDef) => void views.set(id, def)),
    go: vi.fn(),
  };
}

/** A target whose reads of the given names are recorded (the native game / stage bridges create on read). */
function spyReads(target: GamePracticeTarget, names: string[]) {
  const reads: string[] = [];
  for (const name of names) {
    let value: unknown;
    Object.defineProperty(target, name, {
      configurable: true,
      get() {
        reads.push(name);
        return value;
      },
      set(next) {
        value = next;
      },
    });
  }
  return reads;
}

let boot: GamePracticeBoot | null = null;

afterEach(() => {
  boot?.dispose();
  boot = null;
  vi.useRealTimers();
  document.body.replaceChildren();
});

describe("installGamePractice", () => {
  it("publishes the injection's bridge under its existing name and ignores writes", () => {
    const target: GamePracticeTarget = { document };
    boot = installGamePractice(target);
    expect(boot).not.toBeNull();
    const bridge = target[BRIDGE] as Record<string, unknown>;
    expect(Object.keys(bridge)).toEqual(["openSet", "startPoint", "letterChoices"]);
    expect(Object.isFrozen(bridge)).toBe(true);
    const letters = (bridge.letterChoices as (m: string) => Array<{ letter: string }>)(
      "A. go\nB. goes\nC. went\nD. going",
    );
    expect(letters.map((c) => c.letter)).toEqual(["A", "B", "C", "D"]);
    target[BRIDGE] = { openSet: null };
    expect(target[BRIDGE]).toBe(bridge);
    expect(Object.getOwnPropertyDescriptor(target, BRIDGE)?.configurable).toBe(false);
    expect(Object.keys(target).toSorted()).toEqual([BRIDGE, "document"]);
  });

  it("stays inert when the name is already owned or there is no document", () => {
    const legacy = { openSet() {} };
    const owned: GamePracticeTarget = { document, [BRIDGE]: legacy };
    const create = vi.fn();
    expect(installGamePractice(owned, { create })).toBeNull();
    expect(owned[BRIDGE]).toBe(legacy);
    expect(installGamePractice({}, { create })).toBeNull();
    expect(create).not.toHaveBeenCalled();
  });

  it("reads only the desk at install, and stops retrying on a page without it", () => {
    vi.useFakeTimers();
    const target: GamePracticeTarget = { document };
    const reads = spyReads(target, LAZY);
    boot = installGamePractice(target);
    vi.advanceTimersByTime(GAME_PRACTICE_RETRY_LIMIT_MS);
    expect(reads).toEqual([]);
    expect(boot?.registered()).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("registers both practice views once the legacy desk appears, once", () => {
    vi.useFakeTimers();
    const target: GamePracticeTarget = { document };
    const reads = spyReads(target, LAZY);
    boot = installGamePractice(target);
    vi.advanceTimersByTime(GAME_PRACTICE_RETRY_MS * 3);
    expect(boot?.registered()).toBe(false);
    const desk = makeDesk();
    target[DESK] = desk;
    vi.advanceTimersByTime(GAME_PRACTICE_RETRY_MS);
    expect(boot?.registered()).toBe(true);
    expect(desk.registerView).toHaveBeenCalledTimes(2);
    expect([...desk.views.keys()]).toEqual(["gamepractice", "gamepracset"]);
    expect(desk.views.get("gamepractice")).toMatchObject({ title: "刷题", wide: true });
    expect(desk.views.get("gamepracset")).toMatchObject({ title: "刷题", wide: true });
    expect(typeof desk.views.get("gamepracset")?.keydown).toBe("function");
    vi.advanceTimersByTime(GAME_PRACTICE_RETRY_MS * 10);
    expect(desk.registerView).toHaveBeenCalledTimes(2);
    expect(vi.getTimerCount()).toBe(0);
    // Registering a view must not create the lazy native game / stage bridges.
    expect(reads).toEqual([]);
  });

  it("registers immediately when the desk is already there", () => {
    const desk = makeDesk();
    boot = installGamePractice({ document }, { desk: () => desk });
    expect(boot?.registered()).toBe(true);
    expect(desk.views.has("gamepracset")).toBe(true);
  });

  it("hands the mode live desk, game, FX, stage and loadout getters", () => {
    const seen: PracticeModeDeps[] = [];
    const target: GamePracticeTarget = { document };
    boot = installGamePractice(target, {
      create: (deps) => {
        seen.push(deps);
        return {
          openSet: vi.fn(),
          startPoint: vi.fn(),
          letterChoices: vi.fn(),
          register: () => false,
        } as never;
      },
    });
    const deps = seen[0];
    expect(deps.document).toBe(document);
    expect([deps.desk, deps.game, deps.fx, deps.stage, deps.loadout]).toEqual([
      null,
      null,
      null,
      null,
      null,
    ]);
    const desk = makeDesk();
    const game = { call: vi.fn() };
    const fx = { play: vi.fn() };
    const stage = { create: vi.fn() };
    const loadout = { current: vi.fn() };
    Object.assign(target, {
      [DESK]: desk,
      [LAZY[0]]: game,
      [LAZY[1]]: fx,
      [LAZY[2]]: stage,
      [LAZY[3]]: loadout,
    });
    expect(deps.desk).toBe(desk);
    expect(deps.game).toBe(game);
    expect(deps.fx).toBe(fx);
    expect(deps.stage).toBe(stage);
    expect(deps.loadout).toBe(loadout);
  });
});

describe("study-game-practice.css", () => {
  const css = readFileSync(resolve(styles, "study-game-practice.css"), "utf8");
  const modes = readFileSync(resolve(styles, "study-game-modes.css"), "utf8");
  const app = readFileSync(resolve(here, "../../styles/boot/130-study-game-practice.css"), "utf8");

  it("carries the practice styles and is imported by the app", () => {
    expect(css).toContain("#pinkie-study-desk .view.pkp-home");
    expect(css).toContain("#pinkie-study-desk .view.pkp-set");
    expect(app).toContain('@import "../study-game-practice.css";');
    // Moved, not copied: the unimported modes sheet no longer has the practice section.
    expect(modes).not.toContain("laolao-game-practice.css ===");
    expect(modes).not.toContain(".pkp-");
  });

  it("follows the K6 rules", () => {
    expect(css).not.toContain("!important");
    expect(css).not.toContain(":host-context");
    expect(css.split("}").length).toBe(css.split("{").length);
  });
});
