import { describe, expect, it } from "vitest";
import {
  TRANSITION_MODE_IDS,
  TRANSITION_MODES,
  TRANSITION_PALETTE,
  assetUrls,
  back,
  clamp,
  easeInOutCubic,
  easeInQuad,
  easeOutBack,
  easeOutCubic,
  easeOutQuart,
  keys,
  lerp,
  makeParticles,
  pick,
  rng,
  smooth,
} from "./mode-transition-fx.ts";

describe("math/easing helpers", () => {
  it("clamp bounds a value to [a, b], defaulting to [0, 1]", () => {
    expect(clamp(0.5)).toBe(0.5);
    expect(clamp(-1)).toBe(0);
    expect(clamp(2)).toBe(1);
    expect(clamp(15, 10, 20)).toBe(15);
    expect(clamp(5, 10, 20)).toBe(10);
  });

  it("lerp interpolates linearly between its endpoints", () => {
    expect(lerp(0, 10, 0)).toBe(0);
    expect(lerp(0, 10, 1)).toBe(10);
    expect(lerp(0, 10, 0.5)).toBe(5);
    expect(lerp(4, 2, 0.5)).toBe(3);
  });

  it("every easing curve starts at 0 and ends at 1 over [0, 1]", () => {
    for (const ease of [easeOutCubic, easeOutQuart, easeInQuad, easeInOutCubic, smooth]) {
      expect(ease(0)).toBeCloseTo(0, 10);
      expect(ease(1)).toBeCloseTo(1, 10);
    }
  });

  it("easeOutBack and back() overshoot past 1 before settling, and back(s) matches easeOutBack(x, s)", () => {
    expect(easeOutBack(0, 1.7)).toBeCloseTo(0, 10);
    expect(easeOutBack(1, 1.7)).toBeCloseTo(1, 10);
    expect(
      Math.max(...Array.from({ length: 50 }, (_, i) => easeOutBack(i / 49, 1.7))),
    ).toBeGreaterThan(1);
    const curve = back(2.2);
    expect(curve(0.8)).toBeCloseTo(easeOutBack(0.8, 2.2), 10);
  });
});

describe("keys (keyframe interpolation)", () => {
  const frames: [number, number][] = [
    [0, 0],
    [100, 1],
    [200, 0],
  ];

  it("holds the first value before the first keyframe and the last value after the last", () => {
    expect(keys(frames, -50)).toBe(0);
    expect(keys(frames, 0)).toBe(0);
    expect(keys(frames, 500)).toBe(0);
  });

  it("interpolates between adjacent keyframes using the default ease (easeOutCubic)", () => {
    const expected = lerp(0, 1, easeOutCubic(0.5));
    expect(keys(frames, 50)).toBeCloseTo(expected, 10);
  });

  it("uses a per-segment easing override when provided", () => {
    const linearFrames: [number, number, typeof easeInQuad][] = [
      [0, 0],
      [100, 1, (x) => x],
    ];
    expect(keys(linearFrames, 50)).toBeCloseTo(0.5, 10);
  });
});

describe("TRANSITION_MODES", () => {
  it("configures exactly the five shipped modes", () => {
    expect([...TRANSITION_MODE_IDS].toSorted()).toEqual([
      "chat",
      "learning",
      "project",
      "thinking",
      "unrestricted",
    ]);
    expect(Object.keys(TRANSITION_MODES).toSorted()).toEqual([...TRANSITION_MODE_IDS].toSorted());
  });

  it("gives each mode a unique revealType and a motion function of (t, h, pop)", () => {
    const revealTypes = TRANSITION_MODE_IDS.map((id) => TRANSITION_MODES[id].revealType);
    expect(new Set(revealTypes).size).toBe(revealTypes.length);
    for (const id of TRANSITION_MODE_IDS) {
      const state = TRANSITION_MODES[id].motion(500, 200, 300);
      expect(typeof state.ty).toBe("number");
      expect(typeof state.sx).toBe("number");
      expect(typeof state.sy).toBe("number");
      expect(typeof state.rot).toBe("number");
      expect(Number.isFinite(state.ty)).toBe(true);
      expect(Number.isFinite(state.sx)).toBe(true);
      expect(Number.isFinite(state.sy)).toBe(true);
      expect(Number.isFinite(state.rot)).toBe(true);
    }
  });

  it("settles sx/sy back toward 1 once a mode's hop animation has long finished", () => {
    for (const id of TRANSITION_MODE_IDS) {
      const state = TRANSITION_MODES[id].motion(5000, 4000, 300);
      expect(state.sx).toBeCloseTo(1, 1);
      expect(state.sy).toBeCloseTo(1, 1);
    }
  });
});

describe("assetUrls", () => {
  it("builds the five per-mode asset paths", () => {
    expect(assetUrls("chat")).toEqual({
      image: "/laolao-mode-transition-chat.png",
      mask: "/laolao-mode-transition-chat-mask.png",
      plate: "/laolao-mode-transition-chat-plate.webp",
      plateSoft: "/laolao-mode-transition-chat-plate-soft.png",
      charSoft: "/laolao-mode-transition-chat-char-soft.png",
    });
  });

  it("routes every path through a provided asset resolver", () => {
    const urls = assetUrls("project", (p) => `https://cdn.example/${p}`);
    expect(urls.image).toBe("https://cdn.example//laolao-mode-transition-project.png");
    expect(Object.values(urls).every((url) => url.startsWith("https://cdn.example/"))).toBe(true);
  });
});

describe("rng/pick", () => {
  it("is a deterministic seeded generator: same seed, same sequence", () => {
    const a = rng(42);
    const b = rng(42);
    const seqA = Array.from({ length: 5 }, () => a());
    const seqB = Array.from({ length: 5 }, () => b());
    expect(seqA).toEqual(seqB);
  });

  it("produces values in [0, 1)", () => {
    const r = rng(7);
    for (let i = 0; i < 100; i++) {
      const v = r();
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThan(1);
    }
  });

  it("different seeds diverge", () => {
    const a = rng(1)();
    const b = rng(2)();
    expect(a).not.toBe(b);
  });

  it("pick always returns an element of the list", () => {
    const r = rng(3);
    const list = ["a", "b", "c"];
    for (let i = 0; i < 20; i++) {
      expect(list).toContain(pick(r, list));
    }
  });
});

describe("TRANSITION_PALETTE", () => {
  it("has a non-empty color list for every mode", () => {
    for (const id of TRANSITION_MODE_IDS) {
      expect(TRANSITION_PALETTE[id].length).toBeGreaterThan(0);
      for (const color of TRANSITION_PALETTE[id]) {
        expect(color).toMatch(/^#[0-9a-f]{6}$/i);
      }
    }
  });
});

describe("makeParticles", () => {
  it("always produces 26 done-burst particles with a color from the mode palette", () => {
    for (const id of TRANSITION_MODE_IDS) {
      const field = makeParticles(id);
      expect(field.doneBurst).toHaveLength(26);
      for (const p of field.doneBurst) {
        expect(TRANSITION_PALETTE[id]).toContain(p.color);
        expect(typeof p.alt).toBe("boolean");
      }
    }
  });

  it("is deterministic for a given mode id (same id, same field every call)", () => {
    const a = makeParticles("chat");
    const b = makeParticles("chat");
    expect(a).toEqual(b);
  });

  it("populates chat's mode-specific particle groups", () => {
    const field = makeParticles("chat");
    expect(field.burst).toHaveLength(54);
    expect(field.rain).toHaveLength(120);
    expect(field.balloons).toHaveLength(5);
    expect(field.sparkles).toHaveLength(12);
    expect(field.papers).toBeUndefined();
  });

  it("populates project's mode-specific particle groups", () => {
    const field = makeParticles("project");
    expect(field.papers).toHaveLength(11);
    expect(field.rain).toHaveLength(46);
    expect(field.boing).toHaveLength(5);
    expect(field.burst).toBeUndefined();
  });

  it("populates thinking's mode-specific particle groups", () => {
    const field = makeParticles("thinking");
    expect(field.chain).toHaveLength(3);
    expect(field.rings).toHaveLength(16);
    expect(field.converge).toHaveLength(12);
    expect(field.twinkles).toHaveLength(4);
    expect(field.idea).toHaveLength(14);
  });

  it("populates learning's mode-specific particle groups", () => {
    const field = makeParticles("learning");
    expect(field.rain).toHaveLength(40);
    expect(field.papers).toHaveLength(6);
    expect(field.noteStars).toHaveLength(14);
    expect(field.aha).toHaveLength(12);
  });

  it("populates unrestricted's mode-specific particle groups", () => {
    const field = makeParticles("unrestricted");
    expect(field.speed).toHaveLength(18);
    expect(field.streamers).toHaveLength(18);
    expect(field.rain).toHaveLength(50);
    expect(field.splash).toHaveLength(9);
  });
});
