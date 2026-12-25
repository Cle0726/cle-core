import { describe, expect, it, vi } from "vitest";
import { makeParticles, TRANSITION_MODES } from "./mode-transition-fx.ts";
import {
  paintTransitionParticles,
  projectTransitionPoint,
  type TransitionParticleFrame,
  type TransitionParticleList,
} from "./mode-transition-particles.ts";

const mode = TRANSITION_MODES.project;
const imageSize = { w: 1672, h: 941 };
const motion = { sx: 0.9, sy: 1.14, rot: 0.12, ty: 0.055, zoom: 1.07, panX: 0.017 };

function projectParticles(): Extract<TransitionParticleList, { boing: unknown }> {
  const parts = makeParticles("project");
  if (!parts.papers || !parts.boing) {
    throw new Error("wrong mode field");
  }
  return parts as Extract<TransitionParticleList, { boing: unknown }>;
}

// Values from the shipped two-layer projection with 1672x941 source textures.
// Cover both wide and narrow aspect branches; 'plate' parallax deliberately
// differs from the transformed character, even for the same source point.
describe("transition particle source-image projection", () => {
  it.each([
    { w: 1440, h: 800, layer: "plate" as const, x: 1124.946441, y: 569.7446937799043 },
    { w: 390, h: 800, layer: "plate" as const, x: 594.7345904782147, y: 567.56 },
    { w: 1440, h: 800, layer: "char" as const, x: 1121.184379883545, y: 519.4553140304643 },
    { w: 390, h: 800, layer: "char" as const, x: 591.0209488518641, y: 517.9178681420099 },
  ])("projects $layer at $w × $h", ({ w, h, layer, x, y }) => {
    const result = projectTransitionPoint({ w, h, imageSize, motion, mode }, 0.78, 0.7, layer);
    expect(result.x).toBeCloseTo(x, 9);
    expect(result.y).toBeCloseTo(y, 9);
  });

  it("feeds the actual project painter a plate-relative drawer position, not viewport fractions", () => {
    const translate = vi.fn();
    const ctx = new Proxy(
      { translate, globalAlpha: 1 },
      {
        get(target, key) {
          return key in target ? Reflect.get(target, key) : () => {};
        },
      },
    ) as unknown as CanvasRenderingContext2D;
    const parts = projectParticles();
    const t = mode.pop + mode.hop + 60;
    paintTransitionParticles("project", {
      ctx,
      w: 390,
      h: 800,
      t,
      hopT: mode.pop + mode.hop,
      readyAt: null,
      anchor: mode.anchor,
      particles: { ...parts, rain: [], boing: [], papers: [{ ...parts.papers[0], delay: 0 }] },
      imageSize,
      motion,
      doneOrigin: null,
    });
    expect(translate).toHaveBeenCalledWith(594.7345904782147, 567.56);
  });
  it("starts the finished burst at the measured progress tip with the legacy gravity", () => {
    const translate = vi.fn();
    const ctx = new Proxy(
      { translate, globalAlpha: 1 },
      {
        get(target, key) {
          return key in target ? Reflect.get(target, key) : () => {};
        },
      },
    ) as unknown as CanvasRenderingContext2D;
    const parts = projectParticles();
    const frame: TransitionParticleFrame = {
      ctx,
      w: 390,
      h: 800,
      t: 2100,
      hopT: mode.pop + mode.hop,
      readyAt: 2000,
      anchor: mode.anchor,
      imageSize,
      motion,
      particles: {
        ...parts,
        rain: [],
        boing: [],
        papers: [],
        doneBurst: [{ ...parts.doneBurst[0], alt: false, ang: -Math.PI / 2, speed: 0.5 }],
      },
      doneOrigin: { x: 330, y: 720 },
    };
    paintTransitionParticles("project", { ...frame, t: 2000 });
    expect(translate).not.toHaveBeenCalled();
    paintTransitionParticles("project", frame);
    expect(translate).toHaveBeenCalledExactlyOnceWith(330, 676);
  });
});
