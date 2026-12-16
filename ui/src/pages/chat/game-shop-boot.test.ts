import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createShopMode, type ShopModeDeps } from "../../lib/study-game-modes/shop.ts";
import type { StudyDeskViewDef } from "../../lib/study-game-modes/types.ts";
import {
  GAME_SHOP_RETRY_LIMIT_MS,
  GAME_SHOP_RETRY_MS,
  installGameShop,
  type GameShopBoot,
  type GameShopTarget,
} from "./game-shop-boot.ts";

const BRIDGE = "__pinkieGameShop";
const DESK = "__pinkieStudyDesk";
const FX = "__pinkieGameFx";
const FX_RENDERER = "__pinkieGameFxRenderer";
const LOADOUT = "__pinkieLoadout";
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

/** A target with its own event listeners, so the FX-ready hookup can be observed. */
function makeTarget(): GameShopTarget & { emit: (type: string) => void; listeners: number } {
  const listeners = new Map<string, Set<() => void>>();
  return {
    document,
    addEventListener: (type, fn) =>
      void listeners.set(type, (listeners.get(type) ?? new Set()).add(fn)),
    removeEventListener: (type, fn) => void listeners.get(type)?.delete(fn),
    emit: (type) => listeners.get(type)?.forEach((fn) => fn()),
    get listeners() {
      return [...listeners.values()].reduce((n, s) => n + s.size, 0);
    },
  };
}

function capture() {
  const seen: { deps?: ShopModeDeps } = {};
  const create = (deps: ShopModeDeps) => {
    seen.deps = deps;
    return createShopMode(deps);
  };
  return { seen, create };
}

let boot: GameShopBoot | null = null;

afterEach(() => {
  boot?.dispose();
  boot = null;
  vi.useRealTimers();
});

describe("installGameShop", () => {
  it("publishes the injection's shape under its existing name and ignores writes", () => {
    const target: GameShopTarget = { document };
    boot = installGameShop(target);
    expect(boot).not.toBeNull();
    const bridge = target[BRIDGE] as Record<string, unknown>;
    expect(bridge).toBe(boot?.bridge);
    expect(Object.keys(bridge).toSorted()).toEqual(["RARITY", "preview"]);
    expect(Object.isFrozen(bridge)).toBe(true);
    expect(typeof bridge.preview).toBe("function");
    target[BRIDGE] = { RARITY: {} };
    expect(target[BRIDGE]).toBe(bridge);
    expect(Object.keys(target).toSorted()).toEqual(["__pinkieGameShop", "document"]);
  });

  it("stays inert when the name is already owned or there is no document", () => {
    const legacy = { RARITY: {} };
    const owned: GameShopTarget = { document, [BRIDGE]: legacy };
    const create = vi.fn();
    expect(installGameShop(owned, { create })).toBeNull();
    expect(owned[BRIDGE]).toBe(legacy);
    expect(installGameShop({}, { create })).toBeNull();
    expect(create).not.toHaveBeenCalled();
  });

  it("registers the four views once the legacy desk appears", () => {
    vi.useFakeTimers();
    const target: GameShopTarget = { document };
    boot = installGameShop(target);
    expect(boot?.registered()).toBe(false);
    vi.advanceTimersByTime(GAME_SHOP_RETRY_MS * 2);
    const desk = makeDesk();
    target[DESK] = desk;
    vi.advanceTimersByTime(GAME_SHOP_RETRY_MS);
    expect(boot?.registered()).toBe(true);
    expect([...desk.views.keys()]).toEqual(["gameshop", "gamegacha", "gamewardrobe", "gamecodex"]);
    vi.advanceTimersByTime(GAME_SHOP_RETRY_MS * 10);
    expect(desk.registerView).toHaveBeenCalledTimes(4);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("gives up after 20 s when no desk ever appears", () => {
    vi.useFakeTimers();
    boot = installGameShop({ document });
    vi.advanceTimersByTime(GAME_SHOP_RETRY_LIMIT_MS);
    expect(boot?.registered()).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("reads the loadout live and registers the gacha scene when the FX engine is ready", () => {
    const target = makeTarget();
    const { seen, create } = capture();
    boot = installGameShop(target, { create, desk: () => makeDesk() });
    expect(boot?.registered()).toBe(true);
    expect(seen.deps?.loadout).toBeNull();
    const loadout = { styleOf: vi.fn(), tagOf: vi.fn() };
    target[LOADOUT] = loadout;
    expect(seen.deps?.loadout).toBe(loadout);
    // The engine arrives later and announces itself, as before.
    const registerScene = vi.fn();
    target[FX] = { registerScene };
    target.emit("pinkie:gamefx-ready");
    expect(registerScene).toHaveBeenCalledTimes(1);
    expect(registerScene.mock.calls[0]?.[0]).toBe("gacha");
    target.emit("pinkie:gamefx-ready");
    expect(registerScene).toHaveBeenCalledTimes(1);
    boot?.dispose();
    expect(target.listeners).toBe(0);
  });

  it("hands the 3D gacha a renderer() over the engine's own names", () => {
    const target: GameShopTarget = { document };
    const { seen, create } = capture();
    boot = installGameShop(target, { create });
    const gl = { id: "gl" };
    // Injected engine: _renderer().
    const legacy = { registerScene: vi.fn(), _renderer: () => gl };
    target[FX] = legacy;
    const view = seen.deps?.fx;
    expect(view?.renderer?.()).toBe(gl);
    expect(seen.deps?.fx).toBe(view);
    expect(view?.registerScene).toBe(legacy.registerScene);
    // Native bridge: getRenderer(); the injection's window fallback last.
    target[FX] = { getRenderer: () => null, _renderer: () => null };
    target[FX_RENDERER] = gl;
    expect(seen.deps?.fx?.renderer?.()).toBe(gl);
    // An engine that already has renderer() is passed through untouched.
    const own = { renderer: () => gl };
    target[FX] = own;
    expect(seen.deps?.fx).toBe(own);
  });
});

describe("study-game-shop.css", () => {
  const css = readFileSync(resolve(styles, "study-game-shop.css"), "utf8");
  const modes = readFileSync(resolve(styles, "study-game-modes.css"), "utf8");
  const app = readFileSync(resolve(here, "../../styles.css"), "utf8");

  it("carries the shop / gacha / wardrobe / codex styles and is imported by the app", () => {
    expect(css).toContain("#pinkie-study-desk .view.pks-page");
    expect(app).toContain('@import "./styles/study-game-shop.css";');
    // Moved, not copied: the unimported modes sheet no longer has the shop section.
    expect(modes).not.toContain(".pks-page");
  });

  it("follows the K6 rules", () => {
    expect(css).not.toContain("!important");
    expect(css).not.toContain(":host-context");
    expect(css.split("}").length).toBe(css.split("{").length);
  });
});
