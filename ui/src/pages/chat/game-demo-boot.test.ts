/* @vitest-environment jsdom */

// K6 game-demo boot: native port of laolao-game-demo.js (?game-demo).
import { beforeEach, describe, expect, it, vi } from "vitest";
import { installGameDemo, type GameDemoApi, type GameDemoTarget } from "./game-demo-boot.ts";

const DEMO = "__pinkieGameDemo";
const FX = "__pinkieGameFx";

function fakeFx() {
  let tier = "cinematic";
  return {
    tiers: [
      { id: "cinematic", label: "电影级" },
      { id: "quiet", label: "安静" },
    ],
    settings: vi.fn(() => ({ tier, label: tier === "quiet" ? "安静" : "电影级" })),
    setTier: vi.fn((id: string) => {
      tier = id;
    }),
    kinds: ["stars", "ink"],
    hits: ["slash"],
    presets: ["slash"],
    presetLabel: { slash: "一闪" },
    burst: vi.fn(async () => 1),
    hit: vi.fn(async () => 1),
    sigil: vi.fn(async () => 1),
    comet: vi.fn(async () => 1),
    impact: vi.fn(async () => 1),
    cinematic: vi.fn(async () => ({ played: true })),
    playAward: vi.fn(async () => true),
    stats: vi.fn(() => ({
      webgl: false,
      fallback: true,
      contexts: 0,
      rafActive: false,
      frames: 0,
    })),
    fps: vi.fn(() => ({ median: 0, p5: 0, frames: 0 })),
  };
}

function makeTarget(search: string, extra: Record<string, unknown> = {}) {
  const events = new EventTarget();
  return Object.assign(events, {
    document,
    location: { search },
    ...extra,
  }) as unknown as GameDemoTarget & EventTarget;
}

const flush = () =>
  new Promise((resolve) => {
    setTimeout(resolve, 0);
  });

const sectionButtons = () =>
  [...document.querySelectorAll(".pk-gamefx-demo .grid")].map((grid) => grid.children.length);

beforeEach(() => {
  document.body.replaceChildren();
});

describe("installGameDemo", () => {
  it("does nothing without ?game-demo, without a document or when the name is taken", () => {
    const plain = makeTarget("?session=main");
    expect(installGameDemo(plain)).toBe(false);
    expect(Object.hasOwn(plain, DEMO)).toBe(false);
    expect(installGameDemo({ location: { search: "?game-demo" } })).toBe(false);
    const legacy = { playAll() {} };
    const taken = makeTarget("?game-demo", { [DEMO]: legacy });
    expect(installGameDemo(taken)).toBe(false);
    expect((taken as GameDemoTarget)[DEMO]).toBe(legacy);
  });

  it("claims the name at once so the deferred legacy guard exits, ignoring writes", () => {
    const target = makeTarget("?session=main&game-demo");
    expect(installGameDemo(target, { poll: vi.fn() })).toBe(true);
    const api = (target as GameDemoTarget)[DEMO] as GameDemoApi;
    expect(api).toBeTruthy();
    (target as GameDemoTarget)[DEMO] = { playAll() {} };
    expect((target as GameDemoTarget)[DEMO]).toBe(api);
    expect(document.querySelector(".pk-gamefx-demo")).toBeNull();
  });

  it("builds one panel once the FX engine is ready and drives it", async () => {
    const target = makeTarget("?game-demo");
    const poll = vi.fn();
    installGameDemo(target, { poll });
    await flush();
    expect(document.querySelector(".pk-gamefx-demo")).toBeNull();

    const fx = fakeFx();
    (target as GameDemoTarget)[FX] = fx;
    target.dispatchEvent(new Event("pinkie:gamefx-ready"));
    await flush();
    expect(document.querySelectorAll(".pk-gamefx-demo")).toHaveLength(1);
    expect(document.querySelectorAll(".pk-gamefx-demo-stage")).toHaveLength(1);
    // tiers, kinds, hits, crit/sigil/comet, presets, awards
    expect(sectionButtons()).toEqual([2, 2, 1, 5, 1, 6]);
    expect(poll).toHaveBeenCalledWith(expect.any(Function), 500);

    const tierButtons = [...document.querySelectorAll(".pk-gamefx-demo .grid")][0].children;
    expect(tierButtons[0].getAttribute("aria-pressed")).toBe("true");
    (tierButtons[1] as HTMLElement).click();
    expect(fx.setTier).toHaveBeenCalledWith("quiet");
    expect(tierButtons[1].getAttribute("aria-pressed")).toBe("true");
    expect(tierButtons[0].getAttribute("aria-pressed")).toBe("false");

    const kindButtons = [...document.querySelectorAll(".pk-gamefx-demo .grid")][1].children;
    (kindButtons[1] as HTMLElement).click();
    expect(fx.burst).toHaveBeenCalledWith(
      "ink",
      expect.objectContaining({ x: expect.any(Number) }),
    );

    poll.mock.calls[0][0]();
    expect(document.querySelector(".pk-gamefx-demo output")?.textContent).toContain("WebGL flat");

    const api = (target as GameDemoTarget)[DEMO] as GameDemoApi;
    expect(api.form?.id).toBe("daily");
    await expect(api.playAll?.({ gap: 0, cineGap: 0 })).resolves.toEqual([
      "stars",
      "ink",
      "hit:slash",
      "slash:ok",
    ]);
    expect(fx.playAward).toHaveBeenCalledTimes(3);
  });

  it("uses an FX engine that is already published", async () => {
    const target = makeTarget("?game-demo", { [FX]: fakeFx() });
    installGameDemo(target, { poll: vi.fn() });
    await flush();
    expect(document.querySelectorAll(".pk-gamefx-demo")).toHaveLength(1);
  });
});
