/* @vitest-environment jsdom */

// K6 game-sig boot: native replacement for laolao-game-sig.js.
import { describe, expect, it, vi } from "vitest";
import type { StudyGameSigEngine, StudyGameSigOptions } from "../../lib/study-game/types.ts";
import { installGameSig, type GameSigBridge, type GameSigTarget } from "./game-sig-boot.ts";

const SIG = "__pinkieGameSig";
const FX = "__pinkieGameFx";
const ST = "_st";

function harness(extra: Record<string, unknown> = {}) {
  const target: GameSigTarget = { document, ...extra };
  const seen: StudyGameSigOptions[] = [];
  const engine = {
    getState: vi.fn(() => ({ list: [] })),
    ids: ["party"],
  } as unknown as StudyGameSigEngine;
  const create = vi.fn((options: StudyGameSigOptions) => {
    seen.push(options);
    return engine;
  });
  const ok = installGameSig(target, { create });
  const read = () => target[SIG] as GameSigBridge;
  return { target, create, engine, seen, ok, read };
}

describe("installGameSig", () => {
  it("stays inert when the name is already owned", () => {
    const legacy = { of() {} };
    const { ok, create, read } = harness({ [SIG]: legacy });
    expect(ok).toBe(false);
    expect(read()).toBe(legacy);
    expect(create).not.toHaveBeenCalled();
  });

  it("does nothing without a document", () => {
    const target: GameSigTarget = {};
    expect(installGameSig(target, { create: vi.fn() })).toBe(false);
    expect(Object.hasOwn(target, SIG)).toBe(false);
  });

  it("creates one engine on first read, ignores writes and keeps the _st alias", () => {
    const { ok, create, read, target, engine } = harness();
    expect(ok).toBe(true);
    expect(create).not.toHaveBeenCalled();
    const first = read();
    expect(read()).toBe(first);
    expect(create).toHaveBeenCalledTimes(1);
    target[SIG] = { of() {} };
    expect(read()).toBe(first);
    expect(Object.getOwnPropertyDescriptor(target, SIG)?.configurable).toBe(false);
    expect(first.ids).toEqual(["party"]);
    first[ST]();
    expect(engine.getState).toHaveBeenCalledTimes(1);
  });

  it("follows the FX tier's resolution scale live, defaulting to 1", () => {
    const { read, seen, target } = harness();
    read();
    const [options] = seen;
    expect(options.getResolutionScale?.()).toBe(1);
    target[FX] = { settings: () => ({ res: 0.5 }) };
    expect(options.getResolutionScale?.()).toBe(0.5);
    target[FX] = { settings: () => ({ res: 0 }) };
    expect(options.getResolutionScale?.()).toBe(1);
  });

  it("wires the real engine with the injection's keys and form lookup", () => {
    const target: GameSigTarget = { document };
    expect(installGameSig(target)).toBe(true);
    const sig = target[SIG] as GameSigBridge;
    for (const key of ["of", "start", "frame", "stopUlt", "clear", "alive", "_st"]) {
      expect(typeof (sig as unknown as Record<string, unknown>)[key]).toBe("function");
    }
    expect(sig.ids).toHaveLength(24);
    expect(sig.of("daily")).toBe("party");
    expect(sig.of({ id: "learning" })).toBe("pen");
    expect(sig.alive()).toBe(false);
    expect(document.querySelector(".pk-gamefx-sig")).toBeNull();
  });
});
