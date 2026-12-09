import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it, vi } from "vitest";
import { installGameLoadout, type GameLoadoutTarget } from "./game-loadout-boot.ts";

const BRIDGE = "__pinkieLoadout";
const GAME = "__pinkieGame";
const FX = "__pinkieGameFx";
const here = dirname(fileURLToPath(import.meta.url));
const styles = resolve(here, "../../styles");
const read = (name: string) => readFileSync(resolve(styles, name), "utf8");

// What laolao-game-loadout.js published on window.__pinkieLoadout.
const LEGACY_KEYS = [
  "burst",
  "canDemo",
  "current",
  "demo",
  "emblem",
  "hit",
  "result",
  "styleOf",
  "tables",
  "tagOf",
  "ultOf",
];

const target = (): GameLoadoutTarget => ({ document });

describe("installGameLoadout", () => {
  it("publishes the injection's shape under __pinkieLoadout, frozen, ignoring writes", () => {
    const t = target();
    const bridge = installGameLoadout(t);
    expect(bridge).not.toBeNull();
    expect(Object.keys(bridge!).toSorted()).toEqual(LEGACY_KEYS);
    expect(Object.isFrozen(bridge)).toBe(true);
    // The injection's first line is `if (window.__pinkieLoadout) return;`.
    expect(Boolean(t[BRIDGE])).toBe(true);
    t[BRIDGE] = { hit: () => false };
    expect(t[BRIDGE]).toBe(bridge);
    expect(Object.getOwnPropertyDescriptor(t, BRIDGE)?.configurable).toBe(false);
  });

  it("stays inert when the name is taken or there is no document", () => {
    const legacy = { current: () => null };
    const taken: GameLoadoutTarget = { document, [BRIDGE]: legacy };
    const create = vi.fn();
    expect(installGameLoadout(taken, { create })).toBeNull();
    expect(taken[BRIDGE]).toBe(legacy);
    expect(create).not.toHaveBeenCalled();
    expect(installGameLoadout({}, { create })).toBeNull();
    expect(create).not.toHaveBeenCalled();
  });

  it("reads the game host and FX engine live, so pieces that load later are used", () => {
    const t = target();
    const bridge = installGameLoadout(t)!;
    const node = document.createElement("div");
    // Nothing published yet: nothing equipped, no engine to play on.
    expect(bridge.current("hit")).toBeNull();
    expect(bridge.hit(node)).toBe(false);

    const hit = vi.fn();
    t[GAME] = { cache: { state: { items: { equipped: { hit: "hit:star" } } } } };
    t[FX] = { hit, burst: vi.fn() };
    expect(bridge.current("hit")).toMatchObject({ slot: "hit", name: "star", fx: "star" });
    expect(bridge.hit(node, { crit: true })).toBe(true);
    expect(hit).toHaveBeenCalledWith(
      "star",
      node,
      expect.objectContaining({ crit: true, palette: ["#FFD36E", "#FF9BC8", "#FFF6DC"] }),
    );
    expect(bridge.tagOf("hit:star")).toBe("星芒炸开，一串玻璃响");
    expect(bridge.canDemo("cover:sakura")).toBe(false);
    expect(bridge.emblem("hit:star").className).toBe("pkl-emblem is-md");
  });
});

describe("study-game loadout styles", () => {
  const css = read("study-game-loadout.css");

  it("are their own stylesheet, imported, and gone from the unimported study-game-modes.css", () => {
    expect(read("../styles.css")).toContain('@import "./styles/study-game-loadout.css";');
    expect(css).toContain(".pkl-emblem");
    expect(read("study-game-modes.css")).not.toContain("laolao-game-loadout.css");
    expect(read("study-game-modes.css")).not.toContain("#pinkie-study-desk .pkl-emblem {");
  });

  it("keep the injection's night selector and use no !important or :host-context()", () => {
    expect(css).not.toMatch(/!important|:host-context/);
    expect(css).toMatch(
      /:root:is\(\[data-pinkie-night\], \[data-theme-mode="dark"\]\) #pinkie-study-desk \.pkl-seal/,
    );
  });

  it("stop emblem animations under reduced motion with enough weight to beat them", () => {
    const block = css.slice(css.lastIndexOf("@media (prefers-reduced-motion: reduce)"));
    // The animated emblem rules are one id + up to three classes/attributes; the injection
    // used !important, this prefix adds three ids instead.
    expect(block).toContain("html:not(#p1):not(#p2):not(#p3) #pinkie-study-desk .pkl-emblem *");
    expect(block).toContain("animation: none;");
  });
});
