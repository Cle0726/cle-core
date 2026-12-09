/* @vitest-environment jsdom */

// K6 game-world boot: native replacement for laolao-game-world.js.
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { StudyDeskViewDef } from "../../lib/study-game-modes/types.ts";
import type { WorldModeDeps } from "../../lib/study-game-modes/world.ts";
import {
  GAME_WORLD_RETRY_LIMIT_MS,
  GAME_WORLD_RETRY_MS,
  installGameWorld,
  type GameWorldBoot,
  type GameWorldTarget,
} from "./game-world-boot.ts";

const BRIDGE = "__pinkieGameWorld";
const DESK = "__pinkieStudyDesk";
const FX = "__pinkieGameFx";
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

function makeTarget(extra: Record<string, unknown> = {}): GameWorldTarget & EventTarget {
  const events = new EventTarget();
  return Object.assign(events, { document, ...extra }) as unknown as GameWorldTarget & EventTarget;
}

/** A target whose reads of the given names are recorded (the lazy native FX bridge creates on read). */
function spyReads(target: GameWorldTarget, names: string[]) {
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

let boot: GameWorldBoot | null = null;

afterEach(() => {
  boot?.dispose();
  boot = null;
  vi.useRealTimers();
  document.body.replaceChildren();
});

describe("installGameWorld", () => {
  it("publishes the injection's bridge under its existing name and ignores writes", () => {
    const target: GameWorldTarget = { document };
    boot = installGameWorld(target);
    expect(boot).not.toBeNull();
    const bridge = target[BRIDGE] as Record<string, unknown>;
    expect(Object.keys(bridge)).toEqual(["layout"]);
    expect(Object.isFrozen(bridge)).toBe(true);
    const spots = (bridge.layout as (n: unknown[]) => unknown[])([{ id: "a" }, { id: "b" }]);
    expect(spots).toHaveLength(2);
    target[BRIDGE] = { layout: null };
    expect(target[BRIDGE]).toBe(bridge);
    expect(Object.keys(target).toSorted()).toEqual(["__pinkieGameWorld", "document"]);
  });

  it("stays inert when the name is already owned or there is no document", () => {
    const legacy = { layout() {} };
    const owned: GameWorldTarget = { document, [BRIDGE]: legacy };
    const create = vi.fn();
    expect(installGameWorld(owned, { create })).toBeNull();
    expect(owned[BRIDGE]).toBe(legacy);
    expect(installGameWorld({}, { create })).toBeNull();
    expect(create).not.toHaveBeenCalled();
  });

  it("does not touch the FX bridge at install time on a page without the desk", () => {
    vi.useFakeTimers();
    const target: GameWorldTarget = { document };
    const reads = spyReads(target, [FX]);
    boot = installGameWorld(target);
    vi.advanceTimersByTime(GAME_WORLD_RETRY_LIMIT_MS);
    expect(reads).toEqual([]);
    expect(boot?.registered()).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("registers the gamemap view and the book scene once the legacy desk appears", () => {
    vi.useFakeTimers();
    const target: GameWorldTarget = { document };
    const registerScene = vi.fn();
    target[FX] = { registerScene };
    boot = installGameWorld(target);
    expect(boot?.registered()).toBe(false);
    expect(registerScene).not.toHaveBeenCalled();
    vi.advanceTimersByTime(GAME_WORLD_RETRY_MS * 3);
    const desk = makeDesk();
    target[DESK] = desk;
    vi.advanceTimersByTime(GAME_WORLD_RETRY_MS);
    expect(boot?.registered()).toBe(true);
    expect(desk.registerView).toHaveBeenCalledTimes(1);
    expect(desk.views.get("gamemap")).toMatchObject({ title: "上岸之书", wide: true });
    expect(registerScene).toHaveBeenCalledTimes(1);
    expect(registerScene.mock.calls[0][0]).toBe("book");
    vi.advanceTimersByTime(GAME_WORLD_RETRY_MS * 10);
    expect(desk.registerView).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("registers the book scene on pinkie:gamefx-ready when FX arrives after the desk, once", () => {
    const desk = makeDesk();
    const target = makeTarget();
    boot = installGameWorld(target, { desk: () => desk });
    expect(boot?.registered()).toBe(true);
    const registerScene = vi.fn();
    target[FX] = { registerScene };
    target.dispatchEvent(new Event("pinkie:gamefx-ready"));
    target.dispatchEvent(new Event("pinkie:gamefx-ready"));
    expect(registerScene).toHaveBeenCalledTimes(1);
    expect(registerScene.mock.calls[0][0]).toBe("book");
  });

  it("stops listening for FX readiness after dispose", () => {
    const target = makeTarget();
    boot = installGameWorld(target, { desk: () => null });
    boot?.dispose();
    const registerScene = vi.fn();
    target[FX] = { registerScene };
    target.dispatchEvent(new Event("pinkie:gamefx-ready"));
    expect(registerScene).not.toHaveBeenCalled();
  });

  it("hands the mode live desk, game, FX and loadout getters", () => {
    const seen: WorldModeDeps[] = [];
    const target: GameWorldTarget = { document };
    boot = installGameWorld(target, {
      create: (deps) => {
        seen.push(deps);
        return { layout: vi.fn(), register: () => false, registerBookScene: () => false } as never;
      },
    });
    const deps = seen[0];
    expect(deps.document).toBe(document);
    expect([deps.desk, deps.game, deps.fx, deps.loadout]).toEqual([null, null, null, null]);
    const desk = makeDesk();
    const game = { call: vi.fn() };
    const fx = { registerScene: vi.fn() };
    const loadout = { current: vi.fn() };
    Object.assign(target, {
      __pinkieStudyDesk: desk,
      __pinkieGame: game,
      __pinkieGameFx: fx,
      __pinkieLoadout: loadout,
    });
    expect(deps.desk).toBe(desk);
    expect(deps.game).toBe(game);
    expect(deps.fx).toBe(fx);
    expect(deps.loadout).toBe(loadout);
  });
});

describe("study-game-world.css", () => {
  const css = readFileSync(resolve(styles, "study-game-world.css"), "utf8");
  const modes = readFileSync(resolve(styles, "study-game-modes.css"), "utf8");
  const app = readFileSync(resolve(here, "../../styles/boot/120-study-game-world.css"), "utf8");

  it("carries the world map styles and is imported by the app", () => {
    expect(css).toContain("#pinkie-study-desk .view.pkw-page");
    expect(app).toContain('@import "../study-game-world.css";');
    // Moved, not copied: the unimported modes sheet no longer has the world section.
    expect(modes).not.toContain(".pkw-");
  });

  it("follows the K6 rules", () => {
    expect(css).not.toContain("!important");
    expect(css).not.toContain(":host-context");
    expect(css.split("}").length).toBe(css.split("{").length);
  });
});
