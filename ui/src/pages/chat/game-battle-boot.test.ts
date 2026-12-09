import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { StudyDeskViewDef } from "../../lib/study-game-modes/types.ts";
import {
  GAME_BATTLE_RETRY_LIMIT_MS,
  GAME_BATTLE_RETRY_MS,
  installGameBattle,
  type GameBattleBoot,
  type GameBattleTarget,
} from "./game-battle-boot.ts";

const BRIDGE = "__pinkieGameBattle";
const DESK = "__pinkieStudyDesk";
const GAME = "__pinkieGame";
const FORM_STAGE = "__pinkieFormStage";
const here = dirname(fileURLToPath(import.meta.url));
const styles = resolve(here, "../../styles");
const read = (name: string) => readFileSync(resolve(styles, name), "utf8");

function makeDesk(state: Record<string, unknown> = {}) {
  const views = new Map<string, StudyDeskViewDef>();
  return {
    views,
    registerView: vi.fn((id: string, def: StudyDeskViewDef) => void views.set(id, def)),
    go: vi.fn(),
    pane: () => ({ state }),
  };
}

/** A target with its own event listeners, so the game-open hookup can be observed. */
function makeTarget(): GameBattleTarget & { emit: (detail: unknown) => void; listeners: number } {
  const events = new EventTarget();
  let listeners = 0;
  return {
    document,
    addEventListener: (type: string, fn: EventListenerOrEventListenerObject | null) => {
      listeners += 1;
      events.addEventListener(type, fn);
    },
    removeEventListener: (type: string, fn: EventListenerOrEventListenerObject | null) => {
      listeners -= 1;
      events.removeEventListener(type, fn);
    },
    emit: (detail) => events.dispatchEvent(new CustomEvent("pinkie:game-open", { detail })),
    get listeners() {
      return listeners;
    },
  };
}

let boot: GameBattleBoot | null = null;

afterEach(() => {
  boot?.dispose();
  boot = null;
  vi.useRealTimers();
});

describe("installGameBattle", () => {
  it("publishes the injection's shape under __pinkieGameBattle, frozen, ignoring writes", () => {
    const t = makeTarget();
    t[DESK] = makeDesk();
    boot = installGameBattle(t);
    expect(boot).not.toBeNull();
    expect(Object.keys(boot!.bridge).toSorted()).toEqual([
      "arena",
      "attach",
      "monsterEnemy",
      "ultThreshold",
    ]);
    expect(Object.isFrozen(boot!.bridge)).toBe(true);
    t[BRIDGE] = { attach: () => null };
    expect(t[BRIDGE]).toBe(boot!.bridge);
    expect(boot!.bridge.ultThreshold()).toBe(10);
  });

  it("stays inert when the name is taken or there is no document", () => {
    const legacy = { attach: () => null };
    const taken: GameBattleTarget = { document, [BRIDGE]: legacy };
    const create = vi.fn();
    expect(installGameBattle(taken, { create })).toBeNull();
    expect(taken[BRIDGE]).toBe(legacy);
    expect(installGameBattle({}, { create })).toBeNull();
    expect(create).not.toHaveBeenCalled();
  });

  it("registers gameguard / gamehunt once the desk appears, retrying every 150 ms for 20 s", () => {
    vi.useFakeTimers();
    const t = makeTarget();
    boot = installGameBattle(t);
    expect(boot!.registered()).toBe(false);
    const desk = makeDesk();
    t[DESK] = desk;
    vi.advanceTimersByTime(GAME_BATTLE_RETRY_MS);
    expect(boot!.registered()).toBe(true);
    expect([...desk.views.keys()].toSorted()).toEqual(["gameguard", "gamehunt"]);

    // A desk that never appears: the retry gives up.
    const late = makeTarget();
    const lateBoot = installGameBattle(late)!;
    vi.advanceTimersByTime(GAME_BATTLE_RETRY_LIMIT_MS + GAME_BATTLE_RETRY_MS);
    late[DESK] = makeDesk();
    vi.advanceTimersByTime(GAME_BATTLE_RETRY_MS * 3);
    expect(lateBoot.registered()).toBe(false);
    lateBoot.dispose();
  });

  it("hands the guard route from pinkie:game-open to the open pane, and unbinds on dispose", () => {
    const t = makeTarget();
    const state: Record<string, unknown> = {};
    t[DESK] = makeDesk(state);
    boot = installGameBattle(t);
    expect(t.listeners).toBe(1);
    t.emit({ id: "guard", opts: { node: "n1" } });
    expect(state.guardRoute).toEqual({ node: "n1" });
    t.emit({ id: "hunt", opts: { node: "n2" } });
    expect(state.guardRoute).toEqual({ node: "n1" });
    boot!.dispose();
    boot = null;
    expect(t.listeners).toBe(0);
  });

  it("overscans the live form-stage hero canvas over the stage's own inline size", () => {
    const t = makeTarget();
    t[GAME] = { portrait: () => "" };
    t[FORM_STAGE] = {
      has: () => true,
      mount: (host: HTMLElement) => {
        // What lib/study-game/form-stage.ts (and the injection) do to their canvas.
        const canvas = document.createElement("canvas");
        canvas.className = "pkfs pkfs--avatar";
        Object.assign(canvas.style, {
          position: "absolute",
          inset: "0",
          width: "100%",
          height: "100%",
        });
        host.append(canvas);
        return { destroy: () => canvas.remove() };
      },
    };
    boot = installGameBattle(t);
    const arena = boot!.bridge.arena({ form: { id: "daily" } as never });
    const canvas = arena.hero.querySelector<HTMLCanvasElement>(":scope > canvas.pkfs")!;
    expect(arena.hero.classList.contains("is-live")).toBe(true);
    expect(canvas.style).toMatchObject({
      left: "-18%",
      top: "-22%",
      right: "auto",
      bottom: "auto",
      width: "136%",
      height: "122%",
    });
    arena.destroy();
  });
});

describe("study-game battle styles", () => {
  const css = read("study-game-battle.css");

  it("are their own stylesheet, imported, and gone from the unimported study-game-modes.css", () => {
    expect(read("boot/180-study-game-battle.css")).toContain('@import "../study-game-battle.css";');
    expect(css).toContain("#pinkie-study-desk .pkb-arena");
    expect(read("study-game-modes.css")).not.toContain("laolao-game-battle.css");
    expect(read("study-game-modes.css")).not.toMatch(/\.pkb-arena\b/);
  });

  it("keep the injection's night award-title selectors and use no !important or :host-context()", () => {
    expect(css).not.toMatch(/!important|:host-context/);
    for (const host of [".pk-drill[data-battle]", ".pkb-guard"]) {
      expect(css).toContain(
        `html[data-pinkie-night]:has(#pinkie-study-desk ${host}) .pk-award-title,`,
      );
    }
  });

  it("stop arena motion under reduced motion with enough weight to beat the arena animations", () => {
    expect(css).toMatch(
      /html:not\(#p1\):not\(#p2\):not\(#p3\) #pinkie-study-desk\[data-reduced="true"\] \.pkb-arena \* \{\s*animation: none;\s*transition: none;/,
    );
  });
});
