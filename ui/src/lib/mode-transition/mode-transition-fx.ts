// Control UI module for the mode-switch transition's pure math, migrated from
// the legacy laolao-mode-transition-fx.js injection: the easing/keyframe
// helpers, the five modes' timing/motion configuration, asset URL building,
// and the seeded particle-field generator. The WebGL stage, canvas painters
// (`FX.*`), and DOM/overlay lifecycle in the legacy file are not pure and stay
// there; see laolao-mode-transition-fx.js's own `_test` export for the same
// split (`MODES`, `makeParticles`, `keys`).
import type { SkinMode } from "../skin/skin-catalog.ts";

/** The five modes the transition FX ships assets and motion curves for (unlike {@link SkinMode}, `metre` has its own entry/exit and is not one of these). */
export const TRANSITION_MODE_IDS = [
  "chat",
  "project",
  "thinking",
  "learning",
  "unrestricted",
] as const;

export type TransitionModeId = Exclude<SkinMode, "metre"> & (typeof TRANSITION_MODE_IDS)[number];

// ---------- easing / keyframes ----------

/** Clamps `x` to `[a, b]` (defaulting to the unit interval). */
export function clamp(x: number, a = 0, b = 1): number {
  return Math.min(b, Math.max(a, x));
}

export function easeOutCubic(x: number): number {
  return 1 - (1 - x) ** 3;
}

export function easeOutQuart(x: number): number {
  return 1 - (1 - x) ** 4;
}

export function easeInQuad(x: number): number {
  return x * x;
}

export function easeInOutCubic(x: number): number {
  return x < 0.5 ? 4 * x * x * x : 1 - (-2 * x + 2) ** 3 / 2;
}

/** Smoothstep: `3x^2 - 2x^3`. */
export function smooth(x: number): number {
  return x * x * (3 - 2 * x);
}

export function easeOutBack(x: number, s = 1.7): number {
  return 1 + (s + 1) * (x - 1) ** 3 + s * (x - 1) ** 2;
}

export function lerp(a: number, b: number, x: number): number {
  return a + (b - a) * x;
}

/** Curries {@link easeOutBack} on its overshoot parameter for use as a `keys()` per-segment ease. */
export function back(s: number): (x: number) => number {
  return (x: number) => easeOutBack(x, s);
}

export type EaseFn = (x: number) => number;
type Keyframe = readonly [number, number] | readonly [number, number, EaseFn];

/**
 * Piecewise-linear-with-easing interpolation over `[[t, value, ease?], ...]`
 * keyframes. Holds the first value before the first keyframe and the last
 * value after the last; each segment eases with `easeOutCubic` unless a
 * per-segment override is given.
 */
export function keys(frames: readonly Keyframe[], t: number): number {
  if (t <= frames[0][0]) {
    return frames[0][1];
  }
  for (let i = 1; i < frames.length; i++) {
    const frame = frames[i];
    const t1 = frame[0];
    const v1 = frame[1];
    const ease = frame[2] ?? easeOutCubic;
    const [t0, v0] = frames[i - 1];
    if (t <= t1) {
      return lerp(v0, v1, ease((t - t0) / (t1 - t0)));
    }
  }
  return frames.at(-1)![1];
}

// ---------- the five modes ----------

export interface TransitionMotionState {
  ty: number;
  sx: number;
  sy: number;
  rot: number;
}

export interface TransitionMode {
  pop: number;
  reveal: number;
  hop: number;
  revealType: 0 | 1 | 2 | 3 | 4;
  charDepth: number;
  anchor: readonly [number, number];
  clipY?: number;
  shadow: readonly [number, number, number, number, number] | null;
  hair: readonly (readonly [number, number, number, number])[];
  haze: readonly [number, number, number];
  rim: readonly [number, number, number];
  /** Per-frame scale/translate/rotation of the character layer, given scene time `t`, hop-relative time `h = t - HOP`, and the mode's `pop` delay. */
  motion: (t: number, h: number, pop: number) => TransitionMotionState;
}

export const TRANSITION_MODES: Record<TransitionModeId, TransitionMode> = {
  chat: {
    pop: 320,
    reveal: 560,
    hop: 420,
    revealType: 0,
    charDepth: 1.22,
    anchor: [0.688, 0.915],
    shadow: [0.678, 0.903, 0.165, 0.05, 1],
    hair: [
      [0, 0, 1, 0.37],
      [0.575, 0, 1, 0.61],
      [0.74, 0, 1, 0.89],
    ],
    haze: [1, 0.965, 0.98],
    rim: [1, 0.9, 0.95],
    motion: (_t, h) => ({
      ty: keys(
        [
          [0, 0],
          [110, 0],
          [330, 0.012],
          [520, 0, easeInQuad],
          [900, 0],
        ],
        h,
      ),
      sy:
        keys(
          [
            [0, 1],
            [110, 0.92],
            [330, 1.085],
            [520, 1.01, easeInQuad],
            [630, 0.93],
            [900, 1, back(2.2)],
          ],
          h,
        ) + (h > 900 ? 0.011 * Math.sin((h - 900) / 380) : 0),
      sx:
        keys(
          [
            [0, 1],
            [110, 1.05],
            [330, 0.96],
            [520, 1, easeInQuad],
            [630, 1.04],
            [900, 1, back(2.2)],
          ],
          h,
        ) - (h > 900 ? 0.005 * Math.sin((h - 900) / 380) : 0),
      rot: 0,
    }),
  },
  project: {
    pop: 300,
    reveal: 640,
    hop: 380,
    revealType: 1,
    charDepth: 0.7,
    anchor: [0.76, 0.705],
    clipY: 0.708,
    shadow: null,
    hair: [
      [0.55, 0.08, 0.9, 0.4],
      [0.58, 0.3, 0.66, 0.62],
    ],
    haze: [0.96, 1, 0.99],
    rim: [0.86, 1, 0.97],
    motion: (t, h, pop) => {
      const peek = -0.27;
      return {
        ty: h < 0 ? peek : lerp(peek, 0, easeOutQuart(clamp(h / 300))),
        sy:
          keys(
            [
              [0, 1],
              [90, 1.08],
              [300, 0.95, easeInQuad],
              [560, 1, back(2)],
            ],
            h,
          ) + (h > 560 ? 0.006 * Math.sin((h - 560) / 420) : 0),
        sx: keys(
          [
            [0, 1],
            [90, 0.95],
            [300, 1.04, easeInQuad],
            [560, 1, back(2)],
          ],
          h,
        ),
        rot: 0.022 * Math.sin((t - pop) / 60) * clamp((t - pop) / 160) * (1 - clamp(h / 260)),
      };
    },
  },
  thinking: {
    pop: 440,
    reveal: 680,
    hop: 640,
    revealType: 2,
    charDepth: 1.22,
    anchor: [0.7, 0.87],
    shadow: null,
    hair: [
      [0.53, 0.12, 0.8, 0.42],
      [0.74, 0.4, 0.92, 0.75],
      [0.68, 0.55, 0.93, 0.9],
    ],
    haze: [0.985, 0.965, 1],
    rim: [0.96, 0.9, 1],
    motion: (t, h, pop) => ({
      ty: 0,
      sy:
        keys(
          [
            [0, 1],
            [130, 1.045],
            [300, 0.985],
            [640, 1, back(1.8)],
          ],
          h,
        ) + (h > 640 ? 0.006 * Math.sin((h - 640) / 520) : 0),
      sx: keys(
        [
          [0, 1],
          [130, 0.975],
          [300, 1.01],
          [640, 1, back(1.8)],
        ],
        h,
      ),
      rot: 0.016 * Math.sin((t - pop) / 700) * clamp((t - pop) / 500),
    }),
  },
  learning: {
    pop: 400,
    reveal: 640,
    hop: 560,
    revealType: 3,
    charDepth: 1.22,
    anchor: [0.73, 1],
    shadow: null,
    hair: [
      [0.45, 0.04, 1, 0.34],
      [0.86, 0.3, 1, 0.62],
      [0.56, 0.56, 0.64, 0.92],
    ],
    haze: [1, 0.985, 0.95],
    rim: [1, 0.95, 0.8],
    motion: (t, h, pop) => ({
      ty: lerp(-0.08, 0, easeOutCubic(clamp((t - pop) / 560))),
      sy:
        keys(
          [
            [0, 1],
            [120, 1.05],
            [290, 0.97, easeInQuad],
            [600, 1, back(2)],
          ],
          h,
        ) + (h > 600 ? 0.007 * Math.sin((h - 600) / 460) : 0),
      sx: keys(
        [
          [0, 1],
          [120, 0.97],
          [290, 1.025, easeInQuad],
          [600, 1, back(2)],
        ],
        h,
      ),
      rot: 0,
    }),
  },
  unrestricted: {
    pop: 260,
    reveal: 460,
    hop: 300,
    revealType: 4,
    charDepth: 1.22,
    anchor: [0.675, 0.92],
    shadow: [0.675, 0.915, 0.09, 0.03, 0.8],
    hair: [
      [0.46, 0.05, 0.82, 0.4],
      [0.7, 0.28, 1, 0.86],
    ],
    haze: [1, 0.975, 0.96],
    rim: [1, 0.95, 0.9],
    motion: (_t, h) => {
      if (h < 0) {
        return { ty: 0, sx: 1, sy: 1, rot: 0 };
      }
      const k = h / 400;
      const f = k - Math.floor(k);
      const amp = lerp(1, 0.35, clamp(h / 1700)) * clamp(h / 120);
      return {
        ty: 0,
        sy: 1 - amp * 0.045 * Math.cos(f * Math.PI * 2),
        sx: 1 + amp * 0.028 * Math.cos(f * Math.PI * 2),
        rot: amp * 0.024 * Math.sin(Math.PI * k),
      };
    },
  },
};

// ---------- assets ----------

export interface TransitionAssetUrls {
  image: string;
  mask: string;
  plate: string;
  plateSoft: string;
  charSoft: string;
}

/**
 * Builds the five per-mode asset paths. `resolveAsset` mirrors the legacy
 * injection's `root.__pinkieAsset` hook (e.g. a CDN/base-path rewrite);
 * defaults to the identity function, returning the bare `/laolao-...` paths.
 */
export function assetUrls(
  id: TransitionModeId,
  resolveAsset: (path: string) => string = (p) => p,
): TransitionAssetUrls {
  const asset = (p: string) => resolveAsset(p);
  return {
    image: asset(`/laolao-mode-transition-${id}.png`),
    mask: asset(`/laolao-mode-transition-${id}-mask.png`),
    plate: asset(`/laolao-mode-transition-${id}-plate.webp`),
    plateSoft: asset(`/laolao-mode-transition-${id}-plate-soft.png`),
    charSoft: asset(`/laolao-mode-transition-${id}-char-soft.png`),
  };
}

// ---------- particles: seeded, time-independent of DOM ----------

/** A small deterministic LCG seeded by `seed`; each call advances and returns a value in `[0, 1)`. */
export function rng(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state * 16807) % 2147483647;
    return (state - 1) / 2147483646;
  };
}

export function pick<T>(r: () => number, list: readonly T[]): T {
  return list[(r() * list.length) | 0];
}

export const TRANSITION_PALETTE: Record<TransitionModeId, readonly string[]> = {
  chat: ["#f06aa6", "#ffd166", "#8ecdf0", "#c9a7f5", "#ff9fc6", "#ffffff"],
  project: ["#59aaa5", "#8fd3c9", "#f483b2", "#ffd166", "#ffffff", "#c5e8e2"],
  thinking: ["#c9a7f5", "#b98bd6", "#ffffff", "#ffd9f0", "#9fd2ea", "#fff4b8"],
  learning: ["#f4c66d", "#ffe08a", "#df8fbd", "#c9a7f5", "#ffffff", "#ffd166"],
  unrestricted: ["#ef568f", "#f3ca63", "#63bfe9", "#9be27f", "#c9a7f5", "#ffffff"],
};

interface DoneBurstParticle {
  ang: number;
  speed: number;
  size: number;
  spin: number;
  rot: number;
  color: string;
  life: number;
  alt: boolean;
}

/**
 * Builds the deterministic (seed derived from `id`) particle field consumed
 * by the legacy injection's canvas painters. Every mode gets a 26-particle
 * `doneBurst` (the "loaded" confetti burst off the progress bar); the rest of
 * the groups are mode-specific and mirror the shape the legacy `FX[id]`
 * painters destructure.
 */
export function makeParticles(id: TransitionModeId) {
  const r = rng(7 + id.length * 13);
  const palette = TRANSITION_PALETTE[id];
  const doneBurst: DoneBurstParticle[] = Array.from({ length: 26 }, () => ({
    ang: -Math.PI * (0.1 + r() * 0.8),
    speed: 0.18 + r() * 0.32,
    size: 4 + r() * 4,
    spin: (r() - 0.5) * 0.03,
    rot: r() * 6,
    color: pick(r, palette),
    life: 650 + r() * 400,
    alt: r() > 0.5,
  }));

  if (id === "chat") {
    const burst = Array.from({ length: 54 }, () => ({
      ang: r() * Math.PI * 2,
      speed: 0.45 + r() * 0.95,
      size: 5 + r() * 6,
      spin: (r() - 0.5) * 0.03,
      rot: r() * 6,
      color: pick(r, palette),
      life: 900 + r() * 700,
    }));
    const rain = Array.from({ length: 120 }, (_, i) => ({
      at: 60 + i * (i < 50 ? 22 : 75),
      x: r(),
      vy: 0.07 + r() * 0.07,
      sway: 18 + r() * 30,
      phase: r() * 6,
      freq: 0.002 + r() * 0.002,
      size: 5 + r() * 5,
      spin: (r() - 0.5) * 0.012,
      rot: r() * 6,
      color: pick(r, palette),
    }));
    const balloonColors = ["#f37cb0", "#ffd166", "#8ecdf0", "#c9a7f5", "#ff9fc6"];
    const balloons = Array.from({ length: 5 }, (_, i) => ({
      at: 120 + i * 360,
      x: 0.08 + i * 0.085 + r() * 0.04,
      size: 24 + r() * 16,
      vy: 0.055 + r() * 0.03,
      sway: 10 + r() * 14,
      phase: r() * 6,
      color: balloonColors[i],
    }));
    const sparkles = Array.from({ length: 12 }, () => ({
      ang: Math.PI + r() * Math.PI,
      dist: 30 + r() * 70,
      size: 3 + r() * 4,
      delay: r() * 120,
    }));
    return { doneBurst, burst, rain, balloons, sparkles };
  }

  if (id === "project") {
    const paperColors = ["#ffffff", "#ffffff", "#fff3b0", "#ffd6e8", "#c9efe9"];
    const papers = Array.from({ length: 11 }, () => ({
      vx: (r() - 0.5) * 0.5,
      vy: -(0.55 + r() * 0.45),
      spin: (r() - 0.5) * 0.016,
      rot: r() * 6,
      w: 18 + r() * 10,
      color: pick(r, paperColors),
      delay: r() * 90,
      life: 1300 + r() * 500,
    }));
    const rain = Array.from({ length: 46 }, (_, i) => ({
      at: 80 + i * 55,
      x: r(),
      vy: 0.06 + r() * 0.05,
      sway: 12 + r() * 20,
      phase: r() * 6,
      freq: 0.002 + r() * 0.002,
      size: 5 + r() * 4,
      spin: (r() - 0.5) * 0.01,
      rot: r() * 6,
      color: pick(r, palette),
    }));
    const boing = Array.from({ length: 5 }, (_, i) => ({ ang: -Math.PI * (0.2 + i * 0.15) }));
    return { doneBurst, papers, rain, boing };
  }

  if (id === "thinking") {
    const chain: [number, number, number][] = [
      [0.62, 0.6, 12],
      [0.53, 0.46, 20],
      [0, 0, 32],
    ];
    const rings = Array.from({ length: 16 }, (_, i) => ({
      at: 100 + i * 210,
      x: 0.05 + r() * 0.5,
      r: 6 + r() * 14,
      vy: 0.035 + r() * 0.03,
      sway: 8 + r() * 16,
      phase: r() * 6,
    }));
    const converge = Array.from({ length: 12 }, (_, i) => ({
      ang: (i / 12) * Math.PI * 2 + r() * 0.3,
      dist: 70 + r() * 50,
      size: 3 + r() * 3,
    }));
    const twinkles: [number, number, number][] = [
      [0.533, 0.085, 0],
      [0.655, 0.07, 1.2],
      [0.715, 0.155, 2.1],
      [0.6, 0.17, 3],
    ];
    const idea = Array.from({ length: 14 }, () => ({
      ang: r() * Math.PI * 2,
      speed: 0.12 + r() * 0.16,
      size: 3 + r() * 3,
      color: pick(r, palette),
    }));
    return { doneBurst, chain, rings, converge, twinkles, idea };
  }

  if (id === "learning") {
    const rainColors = ["#f4c66d", "#ffe08a", "#ffffff", "#df8fbd"];
    const rain = Array.from({ length: 40 }, (_, i) => ({
      at: 60 + i * 70,
      x: r(),
      vy: 0.05 + r() * 0.05,
      sway: 10 + r() * 18,
      phase: r() * 6,
      freq: 0.002 + r() * 0.002,
      size: 4 + r() * 4,
      spin: (r() - 0.5) * 0.006,
      rot: r() * 6,
      color: pick(r, rainColors),
    }));
    const papers = Array.from({ length: 6 }, (_, i) => ({
      at: 150 + i * 420,
      y: 0.15 + r() * 0.5,
      vx: 0.09 + r() * 0.05,
      sway: 30 + r() * 30,
      phase: r() * 6,
      rot: r() * 6,
      spin: (r() - 0.5) * 0.004,
      w: 22 + r() * 10,
    }));
    const noteStarColors = ["#f4c66d", "#ffe08a", "#ffffff"];
    const noteStars = Array.from({ length: 14 }, () => ({
      ang: -Math.PI * (0.15 + r() * 0.7),
      speed: 0.22 + r() * 0.24,
      size: 6 + r() * 5,
      spin: (r() - 0.5) * 0.02,
      rot: r() * 6,
      color: pick(r, noteStarColors),
    }));
    const aha = Array.from({ length: 12 }, () => ({
      ang: -Math.PI * (0.45 + r() * 0.6),
      speed: 0.2 + r() * 0.22,
      size: 5 + r() * 5,
    }));
    return { doneBurst, rain, papers, noteStars, aha };
  }

  // unrestricted
  const speed = Array.from({ length: 18 }, () => ({
    y: r(),
    len: 80 + r() * 160,
    delay: r() * 260,
    v: 2.2 + r() * 1.6,
    w: 1.5 + r() * 2,
  }));
  const streamerColors = ["#ef568f", "#f3ca63", "#63bfe9", "#9be27f", "#c9a7f5"];
  const streamers = Array.from({ length: 18 }, (_, i) => ({
    at: 40 + i * 120,
    x: r(),
    vy: 0.08 + r() * 0.06,
    phase: r() * 6,
    color: pick(r, streamerColors),
    len: 26 + r() * 20,
  }));
  const rain = Array.from({ length: 50 }, (_, i) => ({
    at: 40 + i * 50,
    x: r(),
    vy: 0.08 + r() * 0.07,
    sway: 14 + r() * 22,
    phase: r() * 6,
    freq: 0.002 + r() * 0.003,
    size: 4 + r() * 4,
    spin: (r() - 0.5) * 0.02,
    rot: r() * 6,
    color: pick(r, palette),
  }));
  const splash = Array.from({ length: 9 }, () => ({
    ang: -Math.PI * (0.12 + r() * 0.76),
    speed: 0.1 + r() * 0.12,
    size: 2.5 + r() * 2.5,
    color: pick(r, palette),
  }));
  return { doneBurst, speed, streamers, rain, splash };
}
