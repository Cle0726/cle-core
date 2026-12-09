/* @vitest-environment jsdom */

// K6 game-stage boot: native replacement for laolao-game-stage.js.
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { StudyGameStageApi, StudyGameStageOptions } from "../../lib/study-game/types.ts";
import { getGameStage, installGameStage, type GameStageTarget } from "./game-stage-boot.ts";

const STAGE = "__pinkieGameStage";

// The injection's public surface (laolao-game-stage.js, last line).
const LEGACY_KEYS = [
  "SCENES",
  "actionButton",
  "closeButton",
  "create",
  "ghostButton",
  "icon",
  "optionButton",
  "rankBadge",
  "reduced",
  "sceneOf",
  "sfx",
  "speciesOf",
  "waves",
];

function makeTarget(extra: Record<string, unknown> = {}): GameStageTarget {
  return { document, localStorage: window.localStorage, ...extra };
}

const read = (target: GameStageTarget) => target[STAGE] as StudyGameStageApi;

beforeEach(() => {
  document.body.replaceChildren();
  window.localStorage.clear();
});

describe("installGameStage", () => {
  it("stays inert when the legacy injection (or anything else) already owns the name", () => {
    const legacy = { create() {} };
    const create = vi.fn();
    const target = makeTarget({ [STAGE]: legacy });
    expect(installGameStage(target, { create })).toBe(false);
    expect(target[STAGE]).toBe(legacy);
    expect(create).not.toHaveBeenCalled();
  });

  it("does nothing without a document", () => {
    const target: GameStageTarget = {};
    expect(installGameStage(target, { create: vi.fn() })).toBe(false);
    expect(Object.hasOwn(target, STAGE)).toBe(false);
  });

  it("creates nothing until the bridge is read, then exactly one stage", () => {
    const api = { create: vi.fn() } as unknown as StudyGameStageApi;
    const create = vi.fn(() => api);
    const target = makeTarget();
    expect(installGameStage(target, { create })).toBe(true);
    expect(create).not.toHaveBeenCalled();
    expect(read(target)).toBe(api);
    expect(read(target)).toBe(api);
    expect(create).toHaveBeenCalledTimes(1);
    expect(getGameStage()).toBe(api);
  });

  it("ignores late writes from the injection and is not reconfigurable", () => {
    const target = makeTarget();
    installGameStage(target);
    const first = read(target);
    (target as Record<string, unknown>)[STAGE] = { create() {} };
    expect(read(target)).toBe(first);
    expect(() => Object.defineProperty(target, STAGE, { value: 1, configurable: true })).toThrow(
      TypeError,
    );
    // The injection's own guard sees a truthy bridge and returns.
    expect(Boolean(read(target))).toBe(true);
  });

  it("publishes the injection's API shape on the real stage", () => {
    const target = makeTarget();
    installGameStage(target);
    const stage = read(target);
    expect(Object.keys(stage).toSorted()).toEqual(LEGACY_KEYS);
    expect(stage.SCENES.boss).toBe("巴别塔");
    expect(stage.sceneOf({ qkind: "listen-dialogue" })).toBe("listening");
    const band = stage.create({ scene: "grammar", total: 3 });
    expect(band.root.classList.contains("pkq-band")).toBe(true);
    expect(band.root.querySelector(".pkq-top")).not.toBeNull();
    band.destroy();
  });

  it("resolves game, FX, desk and loadout live, so they may arrive after the stage", () => {
    const seen: StudyGameStageOptions[] = [];
    const target = makeTarget();
    installGameStage(target, {
      create: (options) => {
        seen.push(options);
        return {} as StudyGameStageApi;
      },
    });
    void read(target);
    const options = seen[0];
    expect(options.document).toBe(document);
    expect(options.getGame?.()).toBeNull();
    expect(options.getFx?.()).toBeNull();
    expect(options.getDesk?.()).toBeNull();
    expect(options.loadout).toBeNull();

    const game = { art: vi.fn() };
    const fx = { sfx: vi.fn() };
    const desk = { motion: { reduced: true } };
    const loadout = { burst: vi.fn() };
    Object.assign(target, {
      __pinkieGame: game,
      __pinkieGameFx: fx,
      __pinkieStudyDesk: desk,
      __pinkieLoadout: loadout,
    });
    expect(options.getGame?.()).toBe(game);
    expect(options.getFx?.()).toBe(fx);
    expect(options.getDesk?.()).toBe(desk);
    expect(options.loadout).toBe(loadout);
  });

  it("bursts through a loadout that loaded after the stage, and honours a late desk's reduced motion", () => {
    const target = makeTarget();
    installGameStage(target);
    const stage = read(target);
    expect(stage.reduced()).toBe(false);
    const band = stage.create({ scene: "vocab", total: 2 });
    const burst = vi.fn();
    Object.assign(target, {
      __pinkieLoadout: { burst },
      __pinkieStudyDesk: { motion: { reduced: true } },
    });
    band.defeat();
    expect(burst).toHaveBeenCalledTimes(1);
    expect(burst.mock.calls[0][0]).toBe(band.foe);
    expect(stage.reduced()).toBe(true);
    band.destroy();
  });
});
