import { describe, expect, it, vi } from "vitest";
import { install as installCatBoot } from "../../boot/375-metre-cat.ts";
import * as catBoot from "../metre-cat-boot.ts";
import { METRE_PROMPTS_DATA } from "../metre-prompts/metre-prompts.ts";
import { installMetreCatFrames } from "./metre-cat-frames-boot.ts";
import { ACTS, HEAD, OUTLINE, PALETTE, SIZE, STATES, draw } from "./metre-cat-frames.ts";

describe("legacy Metre cat frame bridge", () => {
  it("publishes exactly the source data and drawing contract", () => {
    const target: Record<string, unknown> = {};
    const bridge = installMetreCatFrames(target)!;
    expect(Object.keys(target)).toEqual(["LaolaoMetreCat"]);
    expect(target.LaolaoMetreCat).toBe(bridge);
    expect(bridge).toEqual({ SIZE, PALETTE, OUTLINE, STATES, ACTS, HEAD, draw });
    const a = { fillStyle: "", fillRect: vi.fn() };
    const b = { fillStyle: "", fillRect: vi.fn() };
    for (const dark of [false, true]) {
      bridge.draw(a, bridge.ACTS.nod.frames[0]!, 2, { dark, x: 3, y: 4 });
      draw(b, ACTS.nod.frames[0]!, 2, { dark, x: 3, y: 4 });
      expect(a.fillRect.mock.calls).toEqual(b.fillRect.mock.calls);
    }
    bridge.HEAD[0] = "disturbed";
    expect(HEAD[0]).not.toBe("disturbed");
    expect(installMetreCatFrames(target)).toBeNull();
  });

  it("the registered boot publishes both data contracts before starting the cat controller", () => {
    const target = globalThis as unknown as Record<string, unknown>;
    const start = vi.spyOn(catBoot, "installMetreCat").mockImplementation(() => {
      expect(target.LaolaoMetreCat).toEqual({ SIZE, PALETTE, OUTLINE, STATES, ACTS, HEAD, draw });
      expect(target.LaolaoMetrePrompts).toEqual(METRE_PROMPTS_DATA);
      return () => {};
    });
    try {
      installCatBoot();
      expect(start).toHaveBeenCalledOnce();
    } finally {
      start.mockRestore();
      delete target.LaolaoMetreCat;
      delete target.LaolaoMetrePrompts;
    }
  });

  it("does not overwrite legacy data in either load order", () => {
    const legacy = { SIZE: 16 };
    const first: Record<string, unknown> = { LaolaoMetreCat: legacy };
    expect(installMetreCatFrames(first)).toBeNull();
    expect(first.LaolaoMetreCat).toBe(legacy);
    const second: Record<string, unknown> = {};
    installMetreCatFrames(second);
    second.LaolaoMetreCat = legacy;
    expect(second.LaolaoMetreCat).toBe(legacy);
    expect(installMetreCatFrames(second)).toBeNull();
  });
});
