/* K6-22a: Study Game FX Engine (migrated from laolao-game-fx.js).
 * Three.js / WebGL2 instanced particle system + 9 cinematic ultimate cut-in shaders + WebAudio synthesis
 * + award playback + settings UI, with automatic DOM flat fallback when WebGL2 or Three.js is unavailable.
 * Zero module-load side effects, zero ambient global writes, zero DOM mutation watchers.
 */

import type {
  CineGeo,
  FxAward,
  FxAwardLevel,
  FxAwardOptions,
  FxBookMode,
  FxCineMode,
  FxCinematicOptions,
  FxCinematicResult,
  FxColorRef,
  FxCometOptions,
  FxFieldName,
  FxFormMeta,
  FxFpsCap,
  FxFpsStats,
  FxHitId,
  FxHitOptions,
  FxHitSpec,
  FxImpactOptions,
  FxKindId,
  FxKindSpec,
  FxLayerSpec,
  FxPattern,
  FxPlayOptions,
  FxPresetId,
  FxRange,
  FxSceneFactory,
  FxSceneHandle,
  FxSettings,
  FxSettingsUiHooks,
  FxSfxOptions,
  FxSigilOptions,
  FxStats,
  FxTarget,
  FxTierConfig,
  FxTierEntry,
  FxTierId,
  Point2D,
  RgbTuple,
  SigMotifId,
  StudyGameFxEngine,
  StudyGameFxOptions,
  ThreeAddonsLike,
  ThreeAttributeLike,
  ThreeComposerLike,
  ThreeLike,
  ThreeMaterialLike,
  ThreeMeshLike,
  ThreeRendererLike,
  ThreeRenderPassLike,
  ThreeSceneLike,
  ThreeTextureLike,
  ThreeVector2Like,
  Vec2Tuple,
} from "./types.ts";

export const GAMEFX_STORAGE_KEY = "pinkie.gamefx.v1";
export const MOTION_STORAGE_KEY = "pinkie.motion.reduce.v1";
export const SOUND_STORAGE_KEY = "pinkie.study.sound.v1";

export const FX_TIERS: Readonly<Record<FxTierId, FxTierConfig>> = {
  cinematic: {
    label: "电影级",
    density: 1,
    bloom: 1,
    dof: true,
    shake: 1,
    hitstop: true,
    cine: "full",
    biqi: true,
    book: "3d",
    fps: 0,
    res: 1,
    volume: 0.8,
  },
  lush: {
    label: "华丽",
    density: 0.7,
    bloom: 0.7,
    dof: false,
    shake: 0.8,
    hitstop: true,
    cine: "full",
    biqi: true,
    book: "3d",
    fps: 60,
    res: 0.85,
    volume: 0.7,
  },
  standard: {
    label: "标准",
    density: 0.45,
    bloom: 0.35,
    dof: false,
    shake: 0.6,
    hitstop: true,
    cine: "short",
    biqi: true,
    book: "3d",
    fps: 60,
    res: 0.75,
    volume: 0.6,
  },
  quiet: {
    label: "安静",
    density: 0,
    bloom: 0,
    dof: false,
    shake: 0,
    hitstop: false,
    cine: "off",
    biqi: false,
    book: "flat",
    fps: 30,
    res: 0.5,
    volume: 0.4,
  },
};

export const FX_TIER_ORDER: readonly FxTierId[] = ["cinematic", "lush", "standard", "quiet"];
export const FX_FIELDS: readonly FxFieldName[] = [
  "density",
  "bloom",
  "dof",
  "shake",
  "hitstop",
  "cine",
  "biqi",
  "book",
  "fps",
  "res",
  "volume",
];

function clamp(v: number, a: number, b: number): number {
  return Math.min(b, Math.max(a, v));
}

export function isFxTierId(v: unknown): v is FxTierId {
  return typeof v === "string" && Object.hasOwn(FX_TIERS, v);
}

export function sanitizeFxField(
  field: FxFieldName,
  v: unknown,
): FxTierConfig[FxFieldName] | undefined {
  if (v === undefined || v === null) {
    return undefined;
  }
  const base = FX_TIERS.cinematic[field];
  if (typeof base === "boolean") {
    return Boolean(v);
  }
  if (field === "cine") {
    return v === "full" || v === "short" || v === "off" ? (v as FxCineMode) : undefined;
  }
  if (field === "book") {
    return v === "flat" ? ("flat" as FxBookMode) : v === "3d" ? ("3d" as FxBookMode) : undefined;
  }
  if (field === "fps") {
    const n = Number(v);
    return n === 0 || n === 30 || n === 60 ? (n as FxFpsCap) : undefined;
  }
  const n = Number(v);
  if (!Number.isFinite(n)) {
    return undefined;
  }
  return field === "res" ? clamp(n, 0.5, 1) : clamp(n, 0, 1);
}

/* ───────────────────────── Particle Materials & Recipes ───────────────────────── */

export const FX_ELEMENTS = {
  STREAK: 0,
  MOTE: 1,
  GLINT: 2,
  RING: 3,
  FLASH: 4,
  SHARD: 5,
  FOIL: 6,
  PETAL: 7,
  INK: 8,
  PUFF: 9,
  EMBER: 10,
  BOKEH: 11,
  BUBBLE: 12,
  FLAKE: 13,
  COIN: 14,
  ARC: 15,
  SIGIL: 16,
  LEAF: 17,
  FEATHER: 18,
  CARD: 19,
  NEON: 20,
  RIPPLE: 21,
  CRESCENT: 22,
  PILLAR: 23,
} as const;

const E = FX_ELEMENTS;

export const FX_LIGHT_ELEMENTS: ReadonlySet<number> = new Set([
  E.STREAK,
  E.MOTE,
  E.GLINT,
  E.RING,
  E.FLASH,
  E.EMBER,
  E.BOKEH,
  E.FLAKE,
  E.ARC,
  E.SIGIL,
  E.NEON,
  E.RIPPLE,
  E.CRESCENT,
  E.PILLAR,
]);

export const FX_POINT_ELEMENTS: ReadonlySet<number> = new Set([
  E.RING,
  E.FLASH,
  E.SIGIL,
  E.RIPPLE,
  E.PILLAR,
  E.CRESCENT,
  E.ARC,
]);

function makeLayer(e: number, n: number, o: Partial<FxLayerSpec> = {}): FxLayerSpec {
  return {
    e,
    n,
    sp: [0, 0],
    life: [0.6, 1],
    size: [4, 8],
    g: 0,
    drag: 2,
    spin: [0, 0],
    turb: [0, 0],
    stretch: 0,
    grow: 0,
    aspect: 1,
    tumble: [0, 0],
    c: [0, 1, 2],
    int: 1,
    delay: 0,
    ...o,
  };
}

function flashLayer(k = 1, o: Partial<FxLayerSpec> = {}): FxLayerSpec {
  return makeLayer(E.FLASH, 1, { life: [0.2, 0.24], size: [110 * k, 130 * k], c: ["h"], ...o });
}

function ringLayer(k = 1, o: Partial<FxLayerSpec> = {}): FxLayerSpec {
  return makeLayer(E.RING, 1, { life: [0.42, 0.5], size: [230 * k, 270 * k], c: [0], ...o });
}

function streaksLayer(n: number, o: Partial<FxLayerSpec> = {}): FxLayerSpec {
  return makeLayer(E.STREAK, n, {
    sp: [420, 1150],
    life: [0.22, 0.55],
    size: [1.7, 2.8],
    g: 280,
    drag: 3.4,
    stretch: 0.042,
    c: ["h", 0, 2],
    ...o,
  });
}

function motesLayer(n: number, o: Partial<FxLayerSpec> = {}): FxLayerSpec {
  return makeLayer(E.MOTE, n, {
    sp: [30, 220],
    life: [0.9, 1.9],
    size: [5, 11],
    g: -24,
    drag: 1.7,
    turb: [10, 1.6],
    c: [0, 2, "h"],
    int: 0.8,
    ...o,
  });
}

function glintsLayer(n: number, o: Partial<FxLayerSpec> = {}): FxLayerSpec {
  return makeLayer(E.GLINT, n, {
    sp: [60, 360],
    life: [0.5, 1.1],
    size: [16, 40],
    drag: 3,
    spin: [-1.2, 1.2],
    c: ["h", 0],
    ...o,
  });
}

function crescentLayer(k = 1, o: Partial<FxLayerSpec> = {}): FxLayerSpec {
  return makeLayer(E.CRESCENT, 1, {
    life: [0.34, 0.38],
    size: [210 * k, 230 * k],
    c: ["h"],
    ...o,
  });
}

function kindSpec(pal: string[], layers: FxLayerSpec[]): FxKindSpec {
  return { pal, layers };
}

export const FX_KINDS: Readonly<Record<FxKindId, FxKindSpec>> = {
  sparkle: kindSpec(
    ["#fff1d0", "#ff9ccb", "#ffffff"],
    [flashLayer(0.7), glintsLayer(10), streaksLayer(16), motesLayer(22)],
  ),
  stars: kindSpec(
    ["#ffd36e", "#ff8fc0", "#fff4d6"],
    [
      flashLayer(0.85),
      ringLayer(0.7),
      glintsLayer(12, { size: [18, 46] }),
      streaksLayer(26),
      motesLayer(18),
    ],
  ),
  confetti: kindSpec(
    ["#DB1F74", "#f2c35b", "#fbf4ee"],
    [
      flashLayer(0.55),
      makeLayer(E.FOIL, 44, {
        sp: [300, 920],
        life: [1.5, 2.5],
        size: [7, 12],
        aspect: 0.55,
        g: 380,
        drag: 2.3,
        turb: [26, 2.2],
        spin: [-4, 4],
        tumble: [5, 11],
      }),
      glintsLayer(6),
      motesLayer(10),
    ],
  ),
  petals: kindSpec(
    ["#ffc6dc", "#f08ab4", "#fff2f7"],
    [
      makeLayer(E.PETAL, 26, {
        sp: [140, 460],
        life: [2, 3.3],
        size: [11, 18],
        aspect: 0.72,
        g: 55,
        drag: 1.9,
        turb: [36, 1.5],
        spin: [-2, 2],
        tumble: [2, 5],
      }),
      motesLayer(16),
      glintsLayer(4),
    ],
  ),
  hearts: kindSpec(
    ["#ff5fa2", "#ffb3d1", "#fff0f6"],
    [
      flashLayer(0.5),
      makeLayer(E.BOKEH, 10, {
        sp: [80, 320],
        life: [1.2, 2.2],
        size: [9, 20],
        g: -60,
        drag: 2,
        turb: [12, 1.4],
        int: 0.6,
      }),
      motesLayer(18),
      streaksLayer(10, { c: [0, "h"] }),
    ],
  ),
  ink: kindSpec(
    ["#24171f", "#43303d", "#DB1F74"],
    [
      makeLayer(E.INK, 7, { sp: [40, 200], life: [1.1, 1.7], size: [60, 150], drag: 4, c: [0, 1] }),
      makeLayer(E.INK, 24, {
        sp: [320, 820],
        life: [0.5, 0.9],
        size: [5, 12],
        g: 640,
        drag: 2.6,
        c: [0],
      }),
      motesLayer(6, { c: [2] }),
    ],
  ),
  crystal: kindSpec(
    ["#a6e6ff", "#c6b0ff", "#ffffff"],
    [
      flashLayer(0.7),
      ringLayer(0.6),
      makeLayer(E.SHARD, 22, {
        sp: [300, 900],
        life: [0.9, 1.6],
        size: [10, 22],
        aspect: 0.55,
        g: 420,
        drag: 1.8,
        spin: [-5, 5],
        tumble: [4, 10],
        int: 0.86,
      }),
      glintsLayer(10),
      motesLayer(14),
    ],
  ),
  bubbles: kindSpec(
    ["#bfefff", "#e2d6ff", "#ffffff"],
    [
      makeLayer(E.BUBBLE, 16, {
        sp: [80, 300],
        life: [1.6, 2.8],
        size: [14, 40],
        g: -140,
        drag: 1.2,
        turb: [22, 2],
        c: [0, 1],
      }),
      motesLayer(10),
    ],
  ),
  snow: kindSpec(
    ["#ffffff", "#cfe6ff", "#8fc6ff"],
    [
      makeLayer(E.FLAKE, 10, {
        sp: [160, 380],
        life: [2.2, 3.4],
        size: [22, 38],
        g: 50,
        drag: 1.6,
        turb: [24, 1.4],
        spin: [-0.8, 0.8],
        c: [1, 2, 0],
      }),
      motesLayer(30, { size: [3, 9], g: 40, c: [0, 1] }),
      glintsLayer(4, { c: ["h", 1] }),
    ],
  ),
  embers: kindSpec(
    ["#ff9a3c", "#ffd25e", "#ff4a2a"],
    [
      flashLayer(0.6, { c: [1] }),
      makeLayer(E.EMBER, 46, {
        sp: [120, 520],
        life: [0.8, 1.9],
        size: [3, 6],
        g: -220,
        drag: 1.4,
        turb: [18, 5],
        c: [0, 2, 1],
      }),
      streaksLayer(14, { c: [1, 0] }),
      makeLayer(E.PUFF, 4, {
        sp: [20, 80],
        life: [1.2, 1.8],
        size: [60, 110],
        g: -60,
        drag: 2,
        grow: 1.4,
        c: ["#3a2a30"],
        int: 0.7,
      }),
    ],
  ),
  notes: kindSpec(
    ["#c46bff", "#ff6fb7", "#7fd3ff"],
    [
      makeLayer(E.RIPPLE, 2, { life: [0.8, 1.1], size: [220, 320], c: [0, 2], delay: [0, 0.12] }),
      motesLayer(22),
      glintsLayer(6),
      streaksLayer(10),
    ],
  ),
  cards: kindSpec(
    ["#fffaf3", "#DB1F74", "#f2c35b"],
    [
      flashLayer(0.5),
      makeLayer(E.CARD, 16, {
        sp: [300, 820],
        life: [1.3, 2.1],
        size: [18, 30],
        aspect: 0.7,
        g: 420,
        drag: 1.6,
        spin: [-3, 3],
        tumble: [3, 8],
        c: [1, 2],
      }),
      glintsLayer(6),
    ],
  ),
  smoke: kindSpec(
    ["#d9cfd6", "#a99aa6", "#efe8ee"],
    [
      makeLayer(E.PUFF, 10, {
        sp: [40, 200],
        life: [1.2, 2.2],
        size: [60, 140],
        g: -50,
        drag: 2.4,
        grow: 1.6,
      }),
      motesLayer(6),
    ],
  ),
  gold: kindSpec(
    ["#ffd25e", "#c8902a", "#fff1c2"],
    [
      flashLayer(0.8),
      ringLayer(0.6),
      makeLayer(E.FOIL, 30, {
        sp: [300, 900],
        life: [1.3, 2.2],
        size: [6, 11],
        aspect: 0.6,
        g: 360,
        drag: 2.2,
        turb: [22, 2],
        spin: [-4, 4],
        tumble: [5, 12],
      }),
      streaksLayer(22, { c: ["h", 0] }),
      glintsLayer(8),
      motesLayer(14),
    ],
  ),
  leaves: kindSpec(
    ["#86b85f", "#c9a227", "#e0782f"],
    [
      makeLayer(E.LEAF, 22, {
        sp: [120, 420],
        life: [2, 3.2],
        size: [14, 24],
        aspect: 0.62,
        g: 90,
        drag: 1.7,
        turb: [44, 1.8],
        spin: [-3, 3],
        tumble: [2, 6],
      }),
      motesLayer(8),
    ],
  ),
  lightning: kindSpec(
    ["#d8f1ff", "#7fb8ff", "#ffffff"],
    [
      flashLayer(1),
      makeLayer(E.ARC, 6, { life: [0.14, 0.26], size: [120, 240], c: ["h", 0], randomAngle: true }),
      streaksLayer(28, { sp: [600, 1400], c: ["h", 1] }),
      glintsLayer(6),
      ringLayer(0.6, { c: [1] }),
    ],
  ),
  neon: kindSpec(
    ["#ff3fd1", "#3ff3ff", "#b3ff3f"],
    [
      flashLayer(0.5),
      makeLayer(E.NEON, 18, {
        sp: [200, 700],
        life: [0.4, 0.9],
        size: [3, 5],
        aspect: [6, 16],
        drag: 3,
        alignV: true,
      }),
      streaksLayer(16),
      ringLayer(0.5, { c: [1] }),
    ],
  ),
  bats: kindSpec(
    ["#3a2438", "#7a2a6a", "#2a1a33"],
    [
      makeLayer(E.INK, 6, { sp: [40, 200], life: [1, 1.5], size: [50, 110], drag: 4, c: [0, 2] }),
      motesLayer(12, { c: [1] }),
    ],
  ),
  gears: kindSpec(
    ["#c9a24a", "#a0a7b4", "#e2c27a"],
    [
      flashLayer(0.6, { c: [2] }),
      makeLayer(E.SHARD, 16, {
        sp: [300, 800],
        life: [0.9, 1.5],
        size: [8, 16],
        aspect: 0.8,
        g: 500,
        drag: 1.6,
        spin: [-6, 6],
        tumble: [6, 12],
      }),
      streaksLayer(22, { c: ["#ffb347", "h"], g: 520 }),
      glintsLayer(4),
    ],
  ),
  feathers: kindSpec(
    ["#ffffff", "#f3e6ff", "#ffe1ee"],
    [
      makeLayer(E.FEATHER, 14, {
        sp: [120, 380],
        life: [2.2, 3.4],
        size: [18, 32],
        aspect: 0.5,
        g: 50,
        drag: 2.2,
        turb: [46, 1.4],
        spin: [-1.4, 1.4],
        tumble: [1.5, 4],
      }),
      motesLayer(16, { c: [1, 2] }),
    ],
  ),
  coins: kindSpec(
    ["#ffd25e", "#c8902a", "#fff1c2"],
    [
      flashLayer(0.6),
      makeLayer(E.COIN, 16, {
        sp: [380, 900],
        life: [1.1, 1.7],
        size: [14, 22],
        g: 760,
        drag: 1.1,
        spin: [-1, 1],
        tumble: [6, 14],
        c: [0],
      }),
      glintsLayer(8),
      streaksLayer(12, { c: ["h", 0] }),
    ],
  ),
  steam: kindSpec(
    ["#ffffff", "#eef2f7", "#dfe6ef"],
    [
      makeLayer(E.PUFF, 7, {
        sp: [60, 200],
        life: [1.1, 2],
        size: [36, 80],
        g: -180,
        drag: 2,
        grow: 1.5,
        int: 0.75,
      }),
      motesLayer(8),
    ],
  ),
};

export const FX_HITS: Readonly<Record<FxHitId, FxHitSpec>> = {
  pop: ["confetti", [streaksLayer(12)]],
  shard: ["crystal", []],
  stamp: [
    "ink",
    [
      ringLayer(0.9, { c: [2] }),
      makeLayer(E.FOIL, 12, {
        sp: [260, 700],
        life: [1, 1.6],
        size: [5, 9],
        aspect: 0.7,
        g: 520,
        drag: 2,
        tumble: [5, 11],
        c: [2],
      }),
      makeLayer(E.PILLAR, 1, { life: [0.3, 0.36], size: [60, 70], c: [2] }),
    ],
  ],
  ink: [
    "ink",
    [
      crescentLayer(1.2, { c: [2], normal: true }),
      crescentLayer(0.8, { c: [2], normal: true, delay: 0.07 }),
      makeLayer(E.INK, 16, {
        sp: [260, 760],
        life: [0.4, 0.8],
        size: [4, 10],
        g: 640,
        drag: 2.6,
        c: [2],
      }),
    ],
  ],
  star: [
    "stars",
    [
      glintsLayer(10, { size: [30, 64] }),
      makeLayer(E.RING, 1, { life: [0.5, 0.6], size: [150, 170], c: [0] }),
      streaksLayer(14, { sp: [500, 1200], c: ["h", 0] }),
    ],
  ],
  bubble: [
    "bubbles",
    [
      makeLayer(E.RIPPLE, 2, {
        life: [0.45, 0.6],
        size: [110, 170],
        c: [0, 1],
        delay: [0, 0.08],
      }),
      makeLayer(E.BUBBLE, 10, {
        sp: [200, 520],
        life: [0.6, 1.1],
        size: [8, 18],
        g: -60,
        drag: 2.4,
        c: [0, 2],
      }),
    ],
  ],
  petal: [
    "petals",
    [
      crescentLayer(0.95, { c: [1] }),
      makeLayer(E.PETAL, 14, {
        sp: [300, 760],
        life: [1, 1.8],
        size: [9, 15],
        aspect: 0.72,
        g: 120,
        drag: 2.4,
        turb: [30, 2],
        spin: [-3, 3],
        tumble: [3, 7],
        c: [0, 1],
      }),
    ],
  ],
  neon: [
    "neon",
    [
      makeLayer(E.ARC, 4, { life: [0.12, 0.22], size: [90, 170], c: [0, 1], randomAngle: true }),
      makeLayer(E.NEON, 14, {
        sp: [400, 1000],
        life: [0.25, 0.5],
        size: [2, 4],
        aspect: [10, 22],
        drag: 4,
        alignV: true,
        c: [1, 2],
      }),
      ringLayer(0.55, { c: [1] }),
    ],
  ],
  rainbow: ["sparkle", [streaksLayer(20, { c: ["#ff6f9f", "#ffd36e", "#6fd3ff", "#9be27f"] })]],
  lens: ["sparkle", [flashLayer(1.3), glintsLayer(8, { size: [30, 64] })]],
  coin: ["coins", []],
  ping: ["sparkle", [makeLayer(E.RIPPLE, 1, { life: [0.5, 0.6], size: [140, 160], c: [0] })]],
  flame: ["embers", []],
  carpet: ["gold", [streaksLayer(10)]],
  sparkle: ["sparkle", []],
  slash: ["sparkle", [crescentLayer(1)]],
  sprinkle: ["confetti", []],
  heart: ["hearts", []],
  constellation: ["stars", [glintsLayer(10)]],
  brush: ["ink", [crescentLayer(1.1, { c: [0], normal: true })]],
  glow: ["sparkle", [motesLayer(24)]],
  glitch: ["neon", []],
  shuriken: ["sparkle", [crescentLayer(0.7), glintsLayer(6)]],
  steam: ["steam", []],
  flake: ["snow", []],
  aurora: [
    "sparkle",
    [
      streaksLayer(18, {
        c: ["#7dffc9", "#6fd3ff", "#c39bff"],
        stretch: 0.07,
        sp: [300, 700],
        g: -60,
      }),
    ],
  ],
};

export const FX_SIG_PARTS: Readonly<Record<SigMotifId, FxLayerSpec[]>> = {
  party: [
    makeLayer(E.FOIL, 18, {
      sp: [500, 1100],
      life: [1.2, 2],
      size: [5, 9],
      aspect: 0.3,
      g: 520,
      drag: 2,
      tumble: [8, 14],
      spin: [-6, 6],
      c: [0, 2, 1],
    }),
  ],
  pen: [
    makeLayer(E.INK, 10, {
      sp: [200, 520],
      life: [0.4, 0.8],
      size: [3, 7],
      g: 600,
      drag: 2.6,
      c: [1],
    }),
    makeLayer(E.CARD, 3, {
      sp: [160, 360],
      life: [1.2, 1.8],
      size: [20, 26],
      aspect: 1,
      g: 260,
      drag: 2,
      tumble: [2, 5],
      c: [0, 2],
    }),
  ],
  blueprint: [
    makeLayer(E.NEON, 10, {
      sp: [160, 420],
      life: [0.4, 0.8],
      size: [2, 3],
      aspect: [8, 14],
      drag: 3,
      alignV: true,
      c: [1, "h"],
    }),
    glintsLayer(4, { c: [2] }),
  ],
  lattice: [
    makeLayer(E.SHARD, 10, {
      sp: [200, 600],
      life: [0.8, 1.3],
      size: [6, 12],
      aspect: 0.5,
      g: 0,
      drag: 3,
      spin: [-3, 3],
      tumble: [3, 7],
      c: [2, "h"],
    }),
  ],
  prism: [streaksLayer(16, { c: ["#ff4a8c", "#ffd65a", "#46e6c8", "#6e8cff"], stretch: 0.06 })],
  lens: [
    makeLayer(E.RIPPLE, 1, { life: [0.5, 0.6], size: [120, 140], c: [2] }),
    makeLayer(E.MOTE, 10, { sp: [10, 60], life: [1, 1.6], size: [3, 6], g: -10, c: ["#f6eee6"] }),
  ],
  chart: [
    makeLayer(E.PUFF, 6, {
      sp: [60, 220],
      life: [0.9, 1.5],
      size: [50, 100],
      drag: 3,
      grow: 1.5,
      c: ["#d8cfc6", "#9d8f86"],
      int: 0.75,
    }),
    makeLayer(E.COIN, 6, {
      sp: [300, 700],
      life: [0.9, 1.4],
      size: [12, 18],
      g: 760,
      tumble: [6, 12],
      c: [0],
    }),
  ],
  orbit: [
    makeLayer(E.RIPPLE, 2, { life: [0.6, 0.8], size: [160, 220], c: [2], delay: [0, 0.1] }),
    motesLayer(12, { g: 0, drag: 0.3, sp: [20, 80], c: [2, "h"] }),
  ],
  dragon: [
    makeLayer(E.EMBER, 30, {
      sp: [200, 700],
      life: [0.8, 1.6],
      size: [3, 6],
      g: -260,
      drag: 1.2,
      turb: [20, 5],
      c: [2, 1],
    }),
    makeLayer(E.PUFF, 3, {
      sp: [20, 80],
      life: [1.2, 1.8],
      size: [70, 120],
      g: -70,
      grow: 1.4,
      c: ["#2a1418"],
      int: 0.6,
    }),
  ],
  carpet: [
    makeLayer(E.FOIL, 20, {
      sp: [200, 600],
      life: [1.4, 2.2],
      size: [6, 10],
      aspect: 0.6,
      g: 260,
      drag: 1.8,
      tumble: [5, 11],
      c: [1, 2],
    }),
    makeLayer(E.PILLAR, 1, { life: [0.5, 0.6], size: [70, 80], c: [1] }),
  ],
  rose: [
    makeLayer(E.PETAL, 14, {
      sp: [120, 380],
      life: [1.6, 2.6],
      size: [10, 16],
      aspect: 0.7,
      g: 60,
      drag: 1.9,
      turb: [30, 1.5],
      spin: [-2, 2],
      tumble: [2, 5],
      c: [0, 1],
    }),
  ],
  aegis: [
    makeLayer(E.ARC, 3, { life: [0.12, 0.2], size: [80, 140], c: ["h", 1], randomAngle: true }),
    streaksLayer(14, { c: [2, "h"], g: 500 }),
  ],
  piping: [
    makeLayer(E.NEON, 18, {
      sp: [200, 600],
      life: [0.9, 1.4],
      size: [2, 3],
      aspect: [2.5, 3.5],
      g: 700,
      drag: 1.4,
      c: [0, 1, 2],
    }),
  ],
  ribbon: [
    makeLayer(E.FEATHER, 6, {
      sp: [120, 320],
      life: [1.6, 2.4],
      size: [16, 26],
      aspect: 0.4,
      g: 40,
      drag: 2,
      turb: [40, 1.4],
      tumble: [1.5, 4],
      c: [0, 2],
    }),
    makeLayer(E.BOKEH, 6, {
      sp: [60, 200],
      life: [1, 1.6],
      size: [10, 18],
      g: -40,
      int: 0.6,
      c: [2],
    }),
  ],
  zodiac: [
    glintsLayer(10, { size: [14, 30], sp: [20, 160], drag: 4, c: [2, "h"] }),
    makeLayer(E.RING, 1, { life: [0.6, 0.7], size: [180, 200], c: [1] }),
  ],
  scroll: [
    makeLayer(E.INK, 8, {
      sp: [220, 560],
      life: [0.4, 0.8],
      size: [4, 9],
      g: 600,
      drag: 2.4,
      c: ["#c4122f"],
    }),
    makeLayer(E.FOIL, 10, {
      sp: [160, 420],
      life: [1.2, 1.9],
      size: [5, 9],
      aspect: 0.6,
      g: 300,
      tumble: [5, 11],
      c: [2],
    }),
  ],
  spotlight: [
    makeLayer(E.BOKEH, 12, {
      sp: [40, 200],
      life: [1, 1.8],
      size: [8, 18],
      g: -30,
      drag: 2,
      int: 0.55,
      c: [0, 1, "w"],
    }),
  ],
  datamosh: [
    makeLayer(E.NEON, 16, {
      sp: [300, 900],
      life: [0.2, 0.45],
      size: [2, 4],
      aspect: [10, 24],
      drag: 4,
      c: [1, 2],
    }),
  ],
  smokeclone: [
    makeLayer(E.PUFF, 8, {
      sp: [80, 260],
      life: [0.9, 1.6],
      size: [50, 110],
      drag: 3,
      grow: 1.6,
      c: ["#cfc6d2", "#8f8596"],
      int: 0.7,
    }),
  ],
  lantern: [
    makeLayer(E.EMBER, 14, {
      sp: [40, 160],
      life: [1.2, 2],
      size: [3, 5],
      g: -140,
      drag: 1,
      turb: [10, 3],
      c: ["#ffb060", "#ffd28a"],
    }),
    makeLayer(E.PUFF, 4, {
      sp: [20, 80],
      life: [1.2, 1.8],
      size: [40, 80],
      g: -160,
      grow: 1.5,
      c: ["#ffffff"],
      int: 0.45,
    }),
  ],
  firstsnow: [
    makeLayer(E.FLAKE, 6, {
      sp: [60, 200],
      life: [2, 3],
      size: [16, 26],
      g: 30,
      drag: 1.8,
      turb: [16, 1.2],
      spin: [-0.6, 0.6],
      c: [0, 2],
    }),
  ],
  aurora: [
    streaksLayer(14, {
      c: ["#7dffd4", "#6fd3ff", "#ffc1e3"],
      stretch: 0.08,
      sp: [200, 520],
      g: -40,
      drag: 1.4,
    }),
  ],
  mortarboard: [
    makeLayer(E.CARD, 4, {
      sp: [300, 700],
      life: [1.2, 1.8],
      size: [18, 24],
      aspect: 1,
      g: 500,
      tumble: [4, 9],
      spin: [-3, 3],
      c: ["#1A1A2E"],
    }),
    makeLayer(E.FOIL, 14, {
      sp: [300, 800],
      life: [1.2, 2],
      size: [5, 9],
      aspect: 0.6,
      g: 360,
      tumble: [5, 11],
      c: [1, 2],
    }),
  ],
  goldseal: [
    makeLayer(E.FOIL, 24, {
      sp: [200, 700],
      life: [1.6, 2.6],
      size: [7, 12],
      aspect: 0.8,
      g: 240,
      drag: 2,
      turb: [24, 2],
      tumble: [4, 10],
      c: [0, 2],
    }),
    makeLayer(E.RING, 1, { life: [0.4, 0.5], size: [150, 170], c: [0] }),
  ],
};

export const FX_PRESETS: readonly FxPresetId[] = [
  "burst",
  "slash",
  "spell",
  "curtain",
  "ink",
  "warp",
  "rain",
  "stamp",
  "beam",
];

export const FX_PRESET_LABEL: Readonly<Record<FxPresetId, string>> = {
  burst: "新星",
  slash: "一闪",
  spell: "法阵",
  curtain: "谢幕",
  ink: "泼墨",
  warp: "跃迁",
  rain: "星落",
  stamp: "落印",
  beam: "天光",
};

export const FX_PRESET_EN: Readonly<Record<FxPresetId, string>> = {
  burst: "NOVA",
  slash: "SEVER",
  spell: "ARCANA",
  curtain: "ENCORE",
  ink: "SUMI-E",
  warp: "HYPERDRIVE",
  rain: "STARFALL",
  stamp: "SEAL",
  beam: "RADIANCE",
};

export const FX_PRESET_GEO: Readonly<Record<FxPresetId, CineGeo>> = {
  burst: { theta: -0.16, h: 0.2, c: [0, 0.02] },
  slash: { theta: -0.36, h: 0.19, c: [0, 0.02] },
  spell: { theta: -0.12, h: 0.16, c: [0, 0.15] },
  curtain: { theta: 0, h: 0.24, c: [0, 0.03] },
  ink: { theta: 0, h: 0.27, c: [-0.3, 0.02] },
  warp: { theta: 0, h: 0.3, c: [-0.3, 0.02] },
  rain: { theta: -0.08, h: 0.19, c: [0, 0.04] },
  stamp: { theta: -0.12, h: 0.19, c: [0, 0.03] },
  beam: { theta: 0, h: 0.19, c: [0, 0.02] },
};

export const FX_PRESET_TIMING: Readonly<Record<FxPresetId, number>> = {
  burst: 1.8,
  slash: 1.7,
  spell: 2.3,
  curtain: 2.2,
  ink: 2.2,
  warp: 2,
  rain: 2.1,
  stamp: 1.9,
  beam: 1.9,
};

export const FX_KIND_IDS: readonly FxKindId[] = Object.keys(FX_KINDS) as FxKindId[];
export const FX_HIT_IDS: readonly FxHitId[] = Object.keys(FX_HITS) as FxHitId[];

const DEFAULT_ART: Readonly<Record<string, string>> = {
  daily: "laolao-mode-chat-hd.png",
  learning: "laolao-mode-learning-hd.png",
  project: "laolao-mode-project-hd.png",
  thinking: "laolao-mode-thinking-hd.png",
  unrestricted: "laolao-mode-unrestricted-hd.png",
};

const DEFAULT_PALETTE = ["#F7A8C8", "#DB1F74", "#FFD36E"];
const SVG_NS = "http://www.w3.org/2000/svg";
const MAX_PARTICLES = 8192;

/* ───────────────────────── GLSL Shaders ───────────────────────── */

export const FX_GLSL_LIB = `
    const float PI = 3.14159265;
    float hash(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
    float noise(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
      return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x), f.y); }
    float fbm(vec2 p){ float a = 0.5, s = 0.0; for (int i = 0; i < 4; i++) { s += a * noise(p); p = p * 2.03 + 17.1; a *= 0.5; } return s; }
    mat2 rot(float a){ float c = cos(a), s = sin(a); return mat2(c, s, -s, c); }
    float seg(vec2 p, vec2 a, vec2 b){ vec2 pa = p - a, ba = b - a; float h = clamp(dot(pa, ba) / dot(ba, ba), 0.0, 1.0); return length(pa - ba * h); }
    float fill(float d){ float w = max(fwidth(d), 1e-4); return 1.0 - smoothstep(-w, w, d); }
    float hair(float d, float w){ return 1.0 - smoothstep(w * 0.45, w * 1.5, d); }
    float sigilLines(vec2 uv, float draw, float t, float w){
      float r = length(uv), a01 = atan(uv.y, uv.x) / (2.0 * PI) + 0.5, L = 0.0;
      L += hair(abs(r - 0.97), w) * step(a01, draw);
      L += hair(abs(r - 0.935), w) * step(1.0 - a01, draw) * 0.8;
      float ta = fract(a01 + t * 0.018), cell = fract(ta * 120.0), major = step(0.95, fract(floor(ta * 120.0) / 10.0 + 0.001));
      float tlen = mix(0.022, 0.05, major);
      L += hair(abs(cell - 0.5) * (2.0 * PI * r / 120.0), w) * step(0.902 - tlen, r) * step(r, 0.902) * step(ta, draw);
      L += hair(abs(r - 0.845), w) * step(fract(a01 + 0.25), draw);
      float ga = fract(a01 - t * 0.03), gi = floor(ga * 40.0);
      vec2 gq = vec2((fract(ga * 40.0) - 0.5) * (2.0 * PI * 0.775 / 40.0) / 0.04, (r - 0.775) / 0.04);
      float gd = 9.0;
      for (int s = 0; s < 3; s++) {
        float h1 = hash(vec2(gi, float(s) * 7.1)), h2 = hash(vec2(gi + 3.0, float(s) * 3.7 + 1.0));
        vec2 A = vec2(floor(h1 * 3.0) - 1.0, floor(fract(h1 * 7.0) * 3.0) - 1.0) * vec2(0.42, 0.8);
        vec2 B = vec2(floor(h2 * 3.0) - 1.0, floor(fract(h2 * 7.0) * 3.0) - 1.0) * vec2(0.42, 0.8);
        if (length(A - B) > 0.1) gd = min(gd, seg(gq, A, B));
      }
      L += hair(gd * 0.04, w) * step(abs(gq.y), 1.2) * step(ga, draw) * 0.85;
      L += hair(abs(r - 0.70), w) * step(fract(a01 + 0.5), draw);
      vec2 hp = rot(t * 0.05) * uv;
      float hd = 9.0, nd = 9.0;
      for (int i = 0; i < 6; i++) {
        float a0 = float(i) * PI / 3.0 + PI * 0.5;
        vec2 A = 0.70 * vec2(cos(a0), sin(a0)), B = 0.70 * vec2(cos(a0 + 2.0 * PI / 3.0), sin(a0 + 2.0 * PI / 3.0));
        hd = min(hd, seg(hp, A, mix(A, B, clamp(draw * 1.5 - float(i) * 0.07, 0.0, 1.0))));
        nd = min(nd, abs(length(hp - A) - 0.055));
      }
      L += hair(hd, w) + hair(nd, w) * step(0.55, draw);
      L += hair(abs(r - 0.36), w) * step(a01, draw) + hair(abs(r - 0.33), w) * step(1.0 - a01, draw) * 0.7;
      return min(L, 1.6);
    }`;

export const FX_PARTICLE_VS = `
    attribute vec2 aP0; attribute vec2 aVel; attribute vec2 aAcc; attribute vec4 aTime; attribute vec3 aColor; attribute vec4 aMot; attribute vec4 aRot; attribute vec4 aExt;
    uniform float uTime; uniform vec2 uRes; uniform vec2 uShake;
    varying vec2 vUv; varying vec3 vColor; varying float vAlpha; varying float vShape; varying float vLife; varying float vSeed; varying vec2 vSize; varying float vSpin; varying float vTumble; varying float vInt;
    void main(){
      float t = uTime - aTime.x, life = aTime.y;
      if (t < 0.0 || t > life) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
      float shape = aTime.z, size = aTime.w, seed = aRot.w, u = t / life;
      float k = aMot.x, e = exp(-k * t), dt = k > 0.001 ? (1.0 - e) / k : t;
      vec2 p = aP0 + aVel * dt + 0.5 * aAcc * t * t;
      vec2 v = aVel * (k > 0.001 ? e : 1.0) + aAcc * t;
      float ta = aMot.y, tf = aMot.z, ph = seed * 37.0;
      p += ta * vec2(sin(tf * t + ph) - sin(ph) + 0.5 * (sin(2.3 * tf * t + ph * 1.7) - sin(ph * 1.7)), 0.6 * (cos(0.7 * tf * t + ph * 0.9) - cos(ph * 0.9)));
      v += ta * tf * vec2(cos(tf * t + ph) + 1.15 * cos(2.3 * tf * t + ph * 1.7), -0.42 * sin(0.7 * tf * t + ph * 0.9));
      vec2 q = position.xy;
      vec2 sz = vec2(size * aExt.x, size);
      float ang = aRot.x + aRot.y * t;
      float tumble = cos(aExt.y * t + seed * 6.2831);
      float scale = (1.0 + aRot.z * u) * smoothstep(0.0, 0.05, u);
      if (shape < 0.5) {
        float len = clamp(length(v) * aMot.w, size * 2.0, size * 70.0);
        sz = vec2(len, size * 3.0); ang = atan(v.y, v.x); scale = 1.0; q.x -= 0.42;
      } else if (shape > 3.5 && shape < 4.5) { sz = vec2(size * 3.2, size); ang = 0.0; scale = 1.0; }
      else if ((shape > 2.5 && shape < 3.5) || (shape > 20.5 && shape < 21.5)) { ang = 0.0; scale = 1.0; }
      else if (shape > 14.5 && shape < 15.5) { sz = vec2(size, size * 0.34); scale = 1.0; }
      else if (shape > 15.5 && shape < 16.5) { sz = vec2(size, size * aExt.z); ang = 0.0; scale = 1.0; }
      else if (shape > 22.5) { sz = vec2(size * 0.36, size * 2.4); q.y -= 0.5; ang = 0.0; scale = 1.0; }
      else if (shape > 21.5) { scale = 1.0; }
      bool flips = (shape > 4.5 && shape < 7.5) || (shape > 13.5 && shape < 14.5) || (shape > 16.5 && shape < 19.5);
      if (flips) q.x *= mix(0.07, 1.0, abs(tumble));
      vec2 local = q * sz * scale;
      float c = cos(ang), s = sin(ang);
      p += vec2(c * local.x - s * local.y, s * local.x + c * local.y) + uShake;
      gl_Position = vec4(p.x / uRes.x * 2.0 - 1.0, 1.0 - p.y / uRes.y * 2.0, 0.0, 1.0);
      vUv = position.xy * 2.0; vColor = aColor; vShape = shape; vLife = u; vSeed = seed; vSize = sz * max(scale, 0.05); vSpin = ang; vTumble = tumble; vInt = aExt.w;
      vAlpha = smoothstep(0.0, 0.03, u) * (1.0 - smoothstep(0.62, 1.0, u));
    }`;

export const FX_PARTICLE_FS = `
    precision highp float;
    uniform float uGlow; uniform float uDark; uniform float uTime; uniform float uAdd;
    varying vec2 vUv; varying vec3 vColor; varying float vAlpha; varying float vShape; varying float vLife; varying float vSeed; varying vec2 vSize; varying float vSpin; varying float vTumble; varying float vInt;
    ${FX_GLSL_LIB}
    vec4 light(vec3 col, float core, float glow){
      vec3 c = mix(col, vec3(1.0), clamp(core * mix(0.2, 1.0, uDark), 0.0, 1.0));
      float a = clamp(core + glow * uGlow * mix(0.7, 1.0, uDark), 0.0, 1.0);
      return vec4(c * a, a * mix(0.86, 0.0, uDark));
    }
    vec4 solid(vec3 col, float a){ return vec4(col * a, a); }
    float star5(vec2 p, float r, float rf){
      const vec2 k1 = vec2(0.809016994, -0.587785252), k2 = vec2(-0.809016994, -0.587785252);
      p.x = abs(p.x); p -= 2.0 * max(dot(k1, p), 0.0) * k1; p -= 2.0 * max(dot(k2, p), 0.0) * k2; p.x = abs(p.x); p.y -= r;
      vec2 ba = rf * vec2(-k1.y, k1.x) - vec2(0.0, 1.0); float h = clamp(dot(p, ba) / dot(ba, ba), 0.0, r);
      return length(p - ba * h) * sign(p.y * ba.x - p.x * ba.y);
    }
    vec4 fStreak(vec2 uv){
      float along = uv.x * 0.5 + 0.5, d = abs(uv.y);
      float w = mix(0.05, 0.34, pow(along, 1.3));
      float body = (1.0 - smoothstep(0.8, 1.0, uv.x)) * pow(along, 1.5);
      float age = 1.0 - vLife * 0.55;
      return light(vColor, (1.0 - smoothstep(w * 0.45, w, d)) * body * age, exp(-d * d / (w * w * 5.0 + 0.002)) * body * 0.55 * age);
    }
    vec4 fMote(vec2 uv){
      float r = length(uv), tw = 0.7 + 0.3 * sin(uTime * (5.0 + vSeed * 9.0) + vSeed * 50.0), edge = 1.0 - smoothstep(0.7, 1.0, r);
      return light(vColor, exp(-r * r * 26.0) * tw * edge, exp(-r * r * 4.5) * 0.6 * tw * edge);
    }
    vec4 fGlint(vec2 uv){
      vec2 p = rot(vSpin) * uv; float th = 2.6 / vSize.x;
      float rh = (1.0 - smoothstep(th * 0.3, th * 1.6, abs(p.y))) * pow(max(0.0, 1.0 - abs(p.x)), 2.4);
      float rv = (1.0 - smoothstep(th * 0.3, th * 1.6, abs(p.x))) * pow(max(0.0, 1.0 - abs(p.y)), 2.4);
      vec2 d = rot(0.7854) * p;
      float rd = ((1.0 - smoothstep(th * 0.2, th * 1.2, abs(d.y))) * pow(max(0.0, 1.0 - abs(d.x) * 1.9), 2.0) + (1.0 - smoothstep(th * 0.2, th * 1.2, abs(d.x))) * pow(max(0.0, 1.0 - abs(d.y) * 1.9), 2.0)) * 0.35;
      float r = length(p), tw = 0.55 + 0.45 * sin(uTime * (7.0 + vSeed * 6.0) + vSeed * 40.0);
      return light(vColor, (rh + rv + rd) * tw + exp(-r * r * 110.0), exp(-r * r * 14.0) * 0.35 * tw);
    }
    vec4 fRing(vec2 uv){
      float r = length(uv), u = vLife, R = 0.06 + 0.9 * (1.0 - pow(1.0 - u, 3.0));
      float th = mix(0.035, 1.8 / vSize.x, pow(u, 0.5)), dd = abs(r - R), fade = pow(1.0 - u, 1.8);
      float inner = (1.0 - smoothstep(0.0, R, r)) * 0.07 * (1.0 - u);
      return light(vColor, (1.0 - smoothstep(th * 0.4, th, dd)) * fade * 0.9, (exp(-dd * dd / (th * th * 8.0 + 1e-5)) * 0.35 + inner) * fade);
    }
    vec4 fFlash(vec2 uv){
      vec2 c = vec2(uv.x * 3.2, uv.y); float r = length(c), u = vLife;
      float k = smoothstep(0.0, 0.05, u) * pow(1.0 - u, 2.6);
      float streak = exp(-uv.y * uv.y * 300.0) * pow(max(0.0, 1.0 - abs(uv.x)), 1.4);
      return light(vColor, (exp(-r * r * 18.0) + streak * 0.75) * k, exp(-r * r * 3.0) * 0.32 * k);
    }
    vec4 fShard(vec2 uv){
      float kx = 0.42 + 0.32 * hash(vec2(vSeed, 3.1)), sk = (hash(vec2(vSeed, 5.7)) - 0.5) * 0.5;
      vec2 p = vec2(uv.x, uv.y + sk * uv.x);
      float d = (abs(p.x) / kx + abs(p.y)) - 0.94;
      float inside = fill(d * kx * 0.7);
      float facet = step(0.0, p.x * vTumble + p.y * 0.3);
      float lit = mix(0.42, 1.0, facet) * (0.55 + 0.45 * abs(vTumble));
      float edge = 1.0 - smoothstep(0.0, 0.1, abs(d));
      vec3 col = vColor * lit + vec3(1.0) * (pow(abs(vTumble), 22.0) * 0.9 + edge * 0.32);
      return solid(col, inside * (0.8 + 0.2 * facet));
    }
    vec4 fFoil(vec2 uv){
      float inside = fill(max(abs(uv.x), abs(uv.y)) - 0.92), f = abs(vTumble);
      float sheen = 1.0 - smoothstep(0.0, 0.32, abs(uv.x * 0.6 + uv.y * 0.8 - vTumble * 1.6));
      vec3 base = vColor * (vTumble > 0.0 ? 1.0 : 0.7);
      vec3 col = base * (0.4 + 0.72 * f * f) + vec3(1.0) * (pow(f, 28.0) * 0.85 + sheen * 0.32 * f);
      return solid(col, inside);
    }
    vec4 fPetal(vec2 uv){
      float y = -uv.y, w = 0.72 * sqrt(max(0.0, 1.0 - y * y)) * (0.8 + 0.3 * y);
      float notch = 0.2 * (1.0 - smoothstep(0.0, 0.1, abs(uv.x))) * smoothstep(0.55, 1.0, y);
      float inside = fill(max(abs(uv.x) - w, y - 1.0 + notch));
      vec3 col = mix(vColor * 0.8, mix(vColor, vec3(1.0), 0.42), smoothstep(-1.0, 1.0, y));
      col -= (1.0 - smoothstep(0.0, 0.03, abs(uv.x))) * smoothstep(1.0, -0.6, y) * 0.1;
      col *= (0.66 + 0.34 * abs(vTumble)) * (vTumble > 0.0 ? 1.0 : 0.88);
      return solid(col, inside * 0.95);
    }
    vec4 fInk(vec2 uv){
      float r = length(uv), n = fbm(uv * 2.4 + vSeed * 13.0), u = vLife;
      float spread = mix(0.32, 0.92, 1.0 - pow(1.0 - min(u * 2.2, 1.0), 3.0));
      float d = r - spread * (0.78 + (n - 0.5) * 0.55);
      float inside = 1.0 - smoothstep(-0.04, 0.03, d), pool = smoothstep(-0.18, 0.0, d) * 0.22;
      float erosion = smoothstep(0.55, 0.8, n + (1.0 - u) * 1.1), grain = 0.9 + 0.1 * noise(uv * 30.0 + vSeed);
      float wash = 0.55 + 0.45 * fbm(uv * 4.0 + vSeed * 7.0);
      return solid(vColor * (1.0 - pool * 0.5), inside * (0.5 + pool) * wash * grain * erosion);
    }
    vec4 fPuff(vec2 uv){
      float r = length(uv), n = fbm(uv * 1.7 + vec2(vSeed * 9.0, uTime * 0.12));
      float body = 1.0 - smoothstep(0.25, 1.0, r + (n - 0.5) * 0.7);
      return solid(vColor * (0.86 + 0.24 * n), body * smoothstep(0.35, 0.7, n + (1.0 - vLife) * 0.8) * 0.42);
    }
    vec4 fEmber(vec2 uv){
      float r = length(uv), fl = 0.55 + 0.45 * sin(uTime * (22.0 + vSeed * 18.0) + vSeed * 90.0);
      vec3 col = mix(vec3(1.0, 0.93, 0.72), vColor, smoothstep(0.0, 0.7, vLife));
      return light(col, exp(-r * r * 16.0) * fl, exp(-r * r * 3.5) * 0.5 * fl);
    }
    vec4 fBokeh(vec2 uv){
      vec2 p = vec2(abs(uv.x), -uv.y) * 0.62 + vec2(0.0, 0.5);
      float d;
      if (p.y + p.x > 1.0) d = length(p - vec2(0.25, 0.75)) - 0.35355;
      else d = sqrt(min(dot(p - vec2(0.0, 1.0), p - vec2(0.0, 1.0)), dot(p - 0.5 * max(p.x + p.y, 0.0), p - 0.5 * max(p.x + p.y, 0.0)))) * sign(p.x - p.y);
      float a = (1.0 - smoothstep(-0.09, 0.07, d)) * 0.5 + (1.0 - smoothstep(0.0, 0.06, abs(d + 0.04))) * 0.22;
      return light(vColor, a * 0.55, a * 0.3);
    }
    vec4 fBubble(vec2 uv){
      float r = length(uv), rim = 1.0 - smoothstep(0.0, 0.07 + 4.0 / vSize.x, abs(r - 0.9));
      vec3 film = 0.55 + 0.45 * cos(6.2831 * (vec3(0.0, 0.33, 0.67) + atan(uv.y, uv.x) * 0.16 + r * 1.3 + vSeed + uTime * 0.15));
      float hl = exp(-dot(uv - vec2(-0.38, -0.42), uv - vec2(-0.38, -0.42)) * 40.0);
      float body = (1.0 - smoothstep(0.86, 0.9, r)) * 0.06;
      vec3 col = mix(vColor, film, 0.65);
      return vec4(col * (rim * 0.6 + body) + vec3(1.0) * hl * 0.9, rim * 0.6 + body + hl * 0.9);
    }
    vec4 fFlake(vec2 uv){
      vec2 p = rot(vSpin) * uv; float r = length(p), a = atan(p.y, p.x), sec = PI / 3.0;
      a = mod(a + sec * 0.5, sec) - sec * 0.5;
      vec2 q = vec2(cos(a), abs(sin(a))) * r; float px = 2.0 / vSize.x;
      float d = min(min(seg(q, vec2(0.0), vec2(0.92, 0.0)), seg(q, vec2(0.42, 0.0), vec2(0.62, 0.2))), min(seg(q, vec2(0.66, 0.0), vec2(0.8, 0.13)), seg(q, vec2(0.22, 0.0), vec2(0.3, 0.09))));
      return light(vColor, 1.0 - smoothstep(px * 0.45, px * 1.3, d), exp(-d * d / (px * px * 10.0)) * 0.15);
    }
    vec4 fCoin(vec2 uv){
      float r = length(uv), inside = fill(r - 0.96), f = abs(vTumble);
      float shade = 0.7 + 0.32 * (-uv.y) * (0.4 + 0.6 * f);
      float emb = 1.0 - smoothstep(0.0, 0.035, abs(star5(uv / 0.5, 0.8, 0.45) * 0.5));
      vec3 face = vColor * shade * (1.0 + emb * 0.3 * (uv.y < 0.0 ? 1.0 : -0.6));
      vec3 col = mix(face, vColor * 0.7, smoothstep(0.78, 0.82, r) - (1.0 - smoothstep(0.0, 0.02, abs(r - 0.8))) * 0.3);
      col = mix(vColor * 0.5, col, smoothstep(0.08, 0.3, f)) + vec3(1.0) * pow(f, 30.0) * 0.75 * (1.0 - r);
      return solid(col, inside);
    }
    vec4 fArc(vec2 uv){
      float x = uv.x, tt = floor(uTime * 24.0);
      float off = ((noise(vec2(x * 3.0 + vSeed * 10.0, tt)) - 0.5) * 0.9 + (noise(vec2(x * 9.0 + vSeed * 20.0, tt * 1.7)) - 0.5) * 0.35) * (1.0 - smoothstep(0.6, 1.0, abs(x)));
      float d = abs(uv.y - off), px = 2.0 / vSize.y, on = step(0.25, hash(vec2(tt, vSeed))), ends = 1.0 - smoothstep(0.85, 1.0, abs(x));
      return light(vColor, (1.0 - smoothstep(px * 0.6, px * 2.0, d)) * on * ends, exp(-d * d * 30.0) * 0.6 * on * ends);
    }
    vec4 fSigil(vec2 uv){
      float u = vLife, draw = smoothstep(0.0, 0.42, u), fade = 1.0 - smoothstep(0.8, 1.0, u), r = length(uv);
      float w = max(2.2 / vSize.x, fwidth(r) * 1.4);
      float lines = sigilLines(uv, draw, uTime, w);
      float lock = smoothstep(0.4, 0.46, u) * (1.0 - smoothstep(0.46, 0.7, u));
      float glow = exp(-abs(r - 0.7) * 30.0) * 0.12 + (1.0 - smoothstep(0.0, 0.97, r)) * 0.07;
      return light(vColor, (lines * (1.0 + lock * 1.4) + exp(-r * r * 500.0) * 1.5) * fade, glow * fade * (1.0 + lock * 2.0));
    }
    vec4 fLeaf(vec2 uv){
      float w = 0.56 * (1.0 - uv.y * uv.y) * (1.0 + 0.1 * uv.y);
      float inside = fill(max(abs(uv.x) - w, abs(uv.y) - 1.0));
      float vein = (1.0 - smoothstep(0.0, 0.035, abs(uv.x))) * 0.25 + (1.0 - smoothstep(0.0, 0.06, abs(fract((uv.y + abs(uv.x) * 0.8) * 4.0) - 0.5))) * 0.08 * step(abs(uv.x), w * 0.85);
      vec3 col = vColor * (0.7 + 0.3 * abs(vTumble)) * (vTumble > 0.0 ? 1.0 : 0.82);
      col = mix(col * 0.9, col * 1.12, smoothstep(-1.0, 1.0, uv.x * 0.6 - uv.y * 0.4)) * (1.0 - vein * 0.3);
      return solid(col, inside);
    }
    vec4 fFeather(vec2 uv){
      float bend = 0.06 * uv.y * uv.y, w = 0.42 * sqrt(max(0.0, 1.0 - uv.y * uv.y)) * (0.9 - 0.25 * uv.y);
      float d = abs(uv.x + bend) - w, barbs = 0.75 + 0.25 * sin(uv.y * 26.0 + abs(uv.x) * 14.0);
      float shaft = 1.0 - smoothstep(0.0, 0.03, abs(uv.x + bend));
      vec3 col = mix(vColor, vColor * 0.74, shaft * 0.6) * (0.8 + 0.2 * abs(vTumble));
      return solid(col, (1.0 - smoothstep(-0.12, 0.02, d)) * barbs * 0.92 * (1.0 - smoothstep(0.85, 1.0, abs(uv.y))));
    }
    vec4 fCard(vec2 uv){
      vec2 b = abs(uv) - vec2(0.8); float rd = length(max(b, 0.0)) + min(max(b.x, b.y), 0.0) - 0.12;
      float inside = fill(rd), border = 1.0 - smoothstep(0.0, 0.045, abs(rd + 0.15));
      vec3 paper = vec3(1.0, 0.985, 0.965);
      vec3 col = vTumble > 0.0 ? mix(paper, vColor, border * 0.9) : mix(vColor, vColor * 0.76, step(0.5, fract((uv.x + uv.y) * 4.0)) * 0.35);
      col = col * (0.72 + 0.28 * abs(vTumble)) + vec3(1.0) * pow(abs(vTumble), 26.0) * 0.35;
      return solid(col, inside);
    }
    vec4 fNeon(vec2 uv){
      vec2 pp = uv * vSize * 0.5; float L = max(0.0, vSize.x * 0.5 - vSize.y * 0.5), h = vSize.y * 0.5;
      float d = seg(pp, vec2(-L, 0.0), vec2(L, 0.0)), fl = step(0.12, hash(vec2(floor(uTime * 20.0), vSeed)));
      return light(vColor, (1.0 - smoothstep(h * 0.12, h * 0.3, d)) * fl, exp(-d * d / (h * h * 0.18)) * 0.7 * fl);
    }
    vec4 fRipple(vec2 uv){
      float r = length(uv), acc = 0.0, th = 2.4 / vSize.x;
      for (int i = 0; i < 3; i++) {
        float k = clamp(vLife * 1.35 - float(i) * 0.17, 0.0, 1.0), R = 0.1 + 0.88 * (1.0 - pow(1.0 - k, 2.2));
        acc += (1.0 - smoothstep(th * 0.4, th * 1.6, abs(r - R))) * (1.0 - k) * step(0.001, k);
      }
      return light(vColor, acc, acc * 0.4);
    }
    vec4 fCrescent(vec2 uv){
      float r = length(uv), ang = atan(uv.y, uv.x), u = vLife;
      float head = mix(-1.5, 1.6, 1.0 - pow(1.0 - min(u / 0.35, 1.0), 3.0)), trail = 2.2;
      float tp = (ang - (head - trail)) / trail, inArc = step(0.0, tp) * step(tp, 1.0);
      float wv = 0.11 * sin(PI * clamp(tp, 0.0, 1.0)) * (1.0 - u * 0.6) + 0.002, d = abs(r - 0.8);
      float core = (1.0 - smoothstep(wv * 0.3, wv, d)) * inArc * pow(max(tp, 0.0), 0.6), fade = 1.0 - smoothstep(0.45, 1.0, u);
      if (uAdd < 0.5) {
        float dry = smoothstep(0.35, 0.6, noise(vec2(ang * 30.0, d * 80.0) + vSeed * 10.0) + tp * 0.3);
        return solid(vColor, core * fade * dry * 0.95);
      }
      return light(vColor, core * fade, exp(-d * d / (wv * wv * 3.0)) * inArc * max(tp, 0.0) * 0.5 * fade);
    }
    vec4 fPillar(vec2 uv){
      float u = vLife, env = smoothstep(0.0, 0.15, u) * (1.0 - smoothstep(0.6, 1.0, u));
      float vf = smoothstep(-1.0, 0.1, uv.y) * (1.0 - smoothstep(0.85, 1.0, uv.y));
      float stream = 0.6 + 0.4 * noise(vec2(uv.x * 6.0, uv.y * 4.0 + uTime * 3.0));
      return light(vColor, exp(-uv.x * uv.x * 40.0) * vf * env * stream, exp(-uv.x * uv.x * 4.0) * 0.45 * vf * env);
    }
    void main(){
      int s = int(vShape + 0.5); vec2 uv = vUv; vec4 c;
      if (s == 0) c = fStreak(uv); else if (s == 1) c = fMote(uv); else if (s == 2) c = fGlint(uv); else if (s == 3) c = fRing(uv);
      else if (s == 4) c = fFlash(uv); else if (s == 5) c = fShard(uv); else if (s == 6) c = fFoil(uv); else if (s == 7) c = fPetal(uv);
      else if (s == 8) c = fInk(uv); else if (s == 9) c = fPuff(uv); else if (s == 10) c = fEmber(uv); else if (s == 11) c = fBokeh(uv);
      else if (s == 12) c = fBubble(uv); else if (s == 13) c = fFlake(uv); else if (s == 14) c = fCoin(uv); else if (s == 15) c = fArc(uv);
      else if (s == 16) c = fSigil(uv); else if (s == 17) c = fLeaf(uv); else if (s == 18) c = fFeather(uv); else if (s == 19) c = fCard(uv);
      else if (s == 20) c = fNeon(uv); else if (s == 21) c = fRipple(uv); else if (s == 22) c = fCrescent(uv); else c = fPillar(uv);
      c *= vAlpha * vInt;
      if (c.a < 0.0004 && max(c.r, max(c.g, c.b)) < 0.0004) discard;
      gl_FragColor = c;
    }`;

export const FX_CINE_VS = `varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`;

export const FX_CINE_FS = `
    precision highp float;
    varying vec2 vUv;
    uniform float uT, uTime, uPreset, uDur, uArtOk, uArtAspect, uArtScale, uDof, uFade, uTheta, uH0;
    uniform vec2 uRes, uFocus, uBc;
    uniform vec3 uC0, uC1, uC2;
    uniform sampler2D uArt;
    ${FX_GLSL_LIB}
    float eOut(float x){ x = clamp(x, 0.0, 1.0); return 1.0 - pow(1.0 - x, 4.0); }
    float eIn(float x){ x = clamp(x, 0.0, 1.0); return x * x * x; }
    float win(float x, float a, float b){ return clamp((x - a) / (b - a), 0.0, 1.0); }
    vec4 over(vec4 top, vec4 under){ return top + under * (1.0 - top.a); }
    vec4 art(vec2 a, float bias){
      if (uArtOk < 0.5 || a.x < 0.0 || a.y < 0.0 || a.x > 1.0 || a.y > 1.0) return vec4(0.0);
      return texture2D(uArt, vec2(a.x, 1.0 - a.y), bias);
    }
    void main(){
      float asp = uRes.x / uRes.y, px = 1.0 / uRes.y, aa = px * 1.2;
      vec2 p = (vUv - 0.5) * vec2(asp, 1.0);
      float T = uT, s = uT * uDur;
      int P = int(uPreset + 0.5);
      bool paper = P == 4;
      float dimIn = eOut(win(T, 0.0, 0.12)), bandK = eOut(win(T, 0.05, 0.27)), coll = eIn(win(T, 0.76, 0.86)), outK = win(T, 0.84, 1.0);
      float dimA = dimIn * (1.0 - eOut(P == 4 ? win(T, 0.74, 0.92) : outK));
      vec3 deep = mix(uC1 * 0.3, vec3(0.025, 0.018, 0.04), 0.6);
      float vig = smoothstep(1.3, 0.2, length(p * vec2(0.72, 1.0)));
      vec3 bgc = paper ? vec3(0.965, 0.94, 0.915) * (0.95 + 0.05 * vig) : deep * (0.5 + 0.7 * vig);
      vec4 C = vec4(bgc, 1.0) * dimA * (paper ? 0.93 : 0.82);
      vec3 hot = mix(uC2, vec3(1.0), 0.35);

      if (!paper) {
        float row = floor((p.y + 2.0) * 150.0), hr = hash(vec2(row, 1.7));
        float sl = step(0.84, hr) * smoothstep(0.72, 1.0, fract(p.x * (0.25 + hr * 0.4) - s * (0.6 + hr * 1.6) + hr * 9.0));
        C.rgb += uC2 * sl * 0.09 * dimA * (1.0 - coll);
      }
      if (P == 2) {
        vec2 sc = vec2(-0.36, -0.3), sq = (p - sc) / vec2(0.56, 0.56 * 0.34);
        float w = max(px * 1.4 / 0.56, fwidth(length(sq)) * 1.3);
        float lines = sigilLines(sq, smoothstep(0.03, 0.42, T), uTime, w) * (1.0 - win(T, 0.8, 0.95));
        float lock = smoothstep(0.42, 0.46, T) * (1.0 - smoothstep(0.46, 0.62, T));
        C.rgb += hot * lines * dimA * (1.0 + lock * 0.7);
        C.rgb += uC2 * exp(-abs(length(sq) - 0.7) * 12.0) * 0.06 * dimA;
        float pil = exp(-(p.x + 0.36) * (p.x + 0.36) * 90.0) * smoothstep(-0.32, 0.5, p.y) * (1.0 - smoothstep(0.3, 0.9, p.y)) * smoothstep(0.2, 0.4, T) * (1.0 - coll);
        C.rgb += hot * pil * 0.35;
      } else if (P == 3) {
        float cone = abs(p.x) - (0.06 + (0.5 - p.y) * 0.32);
        float spot = (1.0 - smoothstep(-0.12, 0.02, cone)) * smoothstep(-0.6, 0.5, p.y) * smoothstep(0.02, 0.2, T);
        float haze = 0.7 + 0.3 * fbm(p * 4.0 + vec2(0.0, -s * 0.15));
        C.rgb += mix(vec3(1.0, 0.92, 0.78), uC2, 0.3) * spot * haze * 0.16 * dimA;
      } else if (P == 5) {
        vec2 q = p - uBc; float r = length(q), an = atan(q.y, q.x) * 160.0 / PI, cell = floor(an), h = hash(vec2(cell, 9.1));
        float lx = abs(fract(an) - 0.5) * (r * PI / 160.0) / px;
        float f = fract(r * (0.9 + h) - s * (1.4 + h * 2.0) + h * 7.0);
        float line = (1.0 - smoothstep(0.4, 1.4, lx)) * step(0.78, h) * pow(smoothstep(0.55, 1.0, f), 2.0) * smoothstep(0.14, 0.7, r);
        C.rgb += mix(uC2, vec3(1.0), 0.65) * line * 0.75 * dimA * (1.0 - coll);
      } else if (P == 6) {
        vec2 q = rot(0.32) * p; float col = floor(q.x * 90.0), h = hash(vec2(col, 4.4));
        float lx = abs(fract(q.x * 90.0) - 0.5) / 90.0 / px;
        float f = fract(q.y * (0.35 + h * 0.5) + s * (0.9 + h * 1.4) + h * 5.0);
        float line = (1.0 - smoothstep(0.35, 1.3, lx)) * step(0.8, h) * pow(smoothstep(0.7, 1.0, f), 4.0);
        C.rgb += mix(uC2, vec3(1.0), 0.6) * line * 0.85 * dimA * (1.0 - coll);
      }

      vec2 b = rot(-uTheta) * (p - uBc);
      float open = 1.0, lead = -9.0;
      if (P == 0 || P == 2 || P == 6 || P == 7) lead = mix(asp * 1.3, -asp * 1.3, bandK);
      else if (P == 1 || P == 8) open = eOut(win(T, 0.12, 0.3));
      float H = uH0 * open * (1.0 - coll);
      float leadM = lead > -8.0 ? smoothstep(lead - aa * 2.0, lead + aa * 2.0, b.x + b.y * 0.45) : 1.0;
      if (P == 3) leadM = 1.0 - smoothstep(asp * 0.75 * bandK - aa, asp * 0.75 * bandK + aa, abs(b.x));
      float mask = (1.0 - smoothstep(H - aa, H + aa, abs(b.y))) * leadM;
      float inkRim = 0.0;
      if (P == 4) {
        vec2 ip = (p - uBc) * vec2(0.6, 1.0);
        float R = (0.06 + 0.3 * eOut(win(T, 0.04, 0.3))) * (1.0 - coll);
        float d = length(ip) - R * (0.86 + (fbm(p * 3.0 + 4.0) - 0.5) * 0.55 + (fbm(p * 11.0 + 9.0) - 0.5) * 0.14);
        mask = 1.0 - smoothstep(-0.006, 0.006, d);
        inkRim = smoothstep(-0.07, 0.0, d) * mask;
        leadM = 1.0;
      } else if (P == 5) {
        float R = 0.34 * eOut(win(T, 0.07, 0.3)) * (1.0 - coll);
        mask = 1.0 - smoothstep(R - aa, R + aa, length(p - uBc));
      }
      if (!paper && P != 5 && P != 3) {
        vec2 b2 = rot(-(uTheta + 0.05)) * (p - uBc - vec2(0.0, -0.018));
        float lead2 = lead > -8.0 ? mix(asp * 1.5, -asp * 1.3, eOut(win(T, 0.09, 0.33))) : -9.0;
        float H2 = uH0 * 1.15 * open * (1.0 - eIn(win(T, 0.73, 0.83)));
        float m2 = (1.0 - smoothstep(H2 - aa, H2 + aa, abs(b2.y))) * (lead2 > -8.0 ? smoothstep(lead2 - aa, lead2 + aa, b2.x + b2.y * 0.45) : 1.0);
        C = over(vec4(mix(deep, uC2, 0.62), 1.0) * m2 * 0.9, C);
      }
      vec3 bb = mix(deep * 1.4, mix(deep, uC1, 0.78), smoothstep(-asp * 0.6, asp * 0.55, b.x));
      bb += uC0 * 0.16 * smoothstep(-uH0 * 0.2, uH0, b.y) * smoothstep(-asp * 0.3, asp * 0.5, b.x);
      bb *= 0.8 + 0.2 * (1.0 - smoothstep(0.0, uH0, abs(b.y)));
      if (paper) { float wash = fbm(p * 5.0 + 3.0); bb = mix(vec3(0.055, 0.04, 0.05), vec3(0.16, 0.12, 0.14), wash * wash) + uC1 * 0.04; }
      vec2 hc = fract(rot(0.785) * p * uRes.y / 6.5) - 0.5;
      float dotR = 0.12 + 0.24 * smoothstep(-0.1, asp * 0.5, b.x);
      if (!paper) bb = mix(bb, bb * 1.22 + uC2 * 0.06, (1.0 - smoothstep(dotR - 0.07, dotR + 0.07, length(hc))) * 0.32);
      float brow = floor(b.y * 130.0), bh = hash(vec2(brow, 3.3));
      if (!paper) bb += vec3(1.0) * step(0.58, bh) * smoothstep(0.62, 1.0, fract(b.x * (0.3 + bh * 0.5) + s * (2.0 + bh * 3.0) + bh * 13.0)) * 0.11;
      float artH = uH0 * 2.0 * 2.15 * uArtScale;
      vec2 artC = vec2(-asp * 0.17 - s * 0.022 + (1.0 - bandK) * 0.22, uH0 * 0.5);
      if (P == 3) artC.x = -asp * 0.06 - s * 0.012;
      if (P == 4) { artC = vec2(0.02 - s * 0.01, -0.02); artH *= 0.66; }
      if (P == 5) { artC = vec2(0.0, uH0 * 0.12); artH *= 0.82; }
      vec2 au = (b - artC) / artH; au = vec2(au.x / uArtAspect, -au.y) + uFocus;
      float bias = uDof > 0.5 ? 4.5 * (1.0 - smoothstep(0.15, 0.42, T)) : 0.0;
      vec4 A = art(au, bias);
      vec4 Ec = art(au + vec2(0.06 * (1.0 - bandK) + 0.018, 0.0), 2.5);
      vec4 Sh = art(au + vec2(-0.014, -0.02), 3.5);
      vec4 Rm = art(au + vec2(-0.007, 0.007), 1.0);
      float rim = clamp(A.a - Rm.a, 0.0, 1.0);
      vec3 ar = A.rgb * 0.95 + uC1 * 0.05 * A.a + hot * rim * 1.4;
      vec4 band = vec4(bb * (1.0 - Sh.a * 0.45), 1.0);
      float echo = 0.42 * (1.0 - smoothstep(0.1, 0.42, T));
      band = over(vec4(uC2 * Ec.a * echo, Ec.a * echo), band);
      if (P == 4) band.rgb = mix(band.rgb, vec3(0.04, 0.03, 0.035), inkRim * 0.85);
      C = over(band * mask * dimIn, C);
      float charM = (P == 4 || P == 5) ? mask : smoothstep(-H - aa, -H + aa, b.y) * leadM * (1.0 - smoothstep(H + uH0 * 1.3, H + uH0 * 1.4, b.y)) * (1.0 - coll) * step(0.0005, H);
      C = over(vec4(ar, A.a) * charM * dimIn, C);
      if (P != 4 && P != 5) {
        float edgeBoost = (P == 8 || P == 1) ? 1.0 + 2.5 * (1.0 - open) : 1.0;
        float e1 = (1.0 - smoothstep(px * 0.8, px * 2.4, abs(abs(b.y) - H))) * leadM * step(0.0005, H);
        float e2 = (1.0 - smoothstep(px * 0.4, px * 1.3, abs(abs(b.y) - H - px * 7.0))) * leadM * step(0.0005, H) * 0.55;
        C.rgb += (hot * e1 * edgeBoost + vec3(1.0) * e2) * dimIn; C.a = max(C.a, e1 * dimIn);
      } else if (P == 5) {
        float R = 0.34 * eOut(win(T, 0.07, 0.3)) * (1.0 - coll), e = 1.0 - smoothstep(px * 0.8, px * 2.6, abs(length(p - uBc) - R));
        C.rgb += hot * e * step(0.001, R); C.a = max(C.a, e);
      }
      if (P == 1) {
        float head = mix(asp * 0.9, -asp * 0.9, eOut(win(T, 0.03, 0.12))), sd = abs(b.y);
        float on = step(head, b.x) * (1.0 - win(T, 0.14, 0.3));
        float sline = (1.0 - smoothstep(px * 1.0, px * 3.0, sd)) * on;
        C.rgb += vec3(1.0) * sline + hot * exp(-sd * sd / (px * px * 90.0)) * on * 0.6; C.a = max(C.a, sline);
      }
      if (P == 8) {
        float bl = exp(-b.y * b.y / (px * px * (6.0 + 400.0 * open))) * (1.0 - win(T, 0.18, 0.36)) * smoothstep(0.02, 0.1, T);
        C.rgb += mix(hot, vec3(1.0), 0.6) * bl; C.a = max(C.a, bl);
      }
      float cl = sin(PI * win(T, 0.76, 0.9));
      float fl = exp(-b.y * b.y / (px * px * (3.0 + 50.0 * (1.0 - coll)))) * cl * (P == 4 || P == 5 ? 0.0 : 1.0);
      C.rgb += mix(hot, vec3(1.0), 0.7) * fl * 1.2; C.a = max(C.a, fl);
      C.rgb += (hash(gl_FragCoord.xy + floor(s * 24.0)) - 0.5) * 0.03 * C.a;
      gl_FragColor = C * uFade;
    }`;

/* ───────────────────────── Audio Timbres & Award Icons ───────────────────────── */

export type FxTimbreTuple = [OscillatorType, number[], number];

export const FX_TIMBRES: Readonly<Record<string, FxTimbreTuple>> = {
  bell: ["sine", [1, 2.76, 5.4], 0.9],
  chime: ["sine", [1, 3, 4.2], 1.2],
  pluck: ["triangle", [1, 2], 0.35],
  synth: ["sawtooth", [1, 1.005], 0.4],
  square: ["square", [1], 0.25],
  brass: ["sawtooth", [1, 2, 3], 0.55],
  harp: ["triangle", [1, 2, 4], 0.8],
  koto: ["triangle", [1, 3], 0.5],
  "music-box": ["sine", [1, 4], 1],
  drum: ["sine", [1], 0.2],
  "8bit": ["square", [1, 2], 0.18],
  choir: ["sine", [1, 2, 3, 4], 1.4],
  sine: ["sine", [1], 0.6],
  bubbly: ["sine", [1, 2], 0.4],
  glass: ["sine", [1, 2.76, 5.4], 1.1],
  click: ["triangle", [1], 0.15],
  roar: ["sawtooth", [1, 0.5], 0.6],
  fanfare: ["sawtooth", [1, 2, 3], 0.55],
  steel: ["triangle", [1, 2.4, 3.9], 0.9],
  pop: ["sine", [1], 0.2],
  twinkle: ["sine", [1, 4], 1.2],
  celesta: ["sine", [1, 4, 8], 0.9],
  guzheng: ["triangle", [1, 3], 0.5],
  whoosh: ["sine", [1, 2], 0.5],
};

export function starFacets(): string {
  const cx = 12;
  const cy = 12.8;
  const R = 10.2;
  const r = 4.3;
  const pts: Vec2Tuple[] = [];
  for (let i = 0; i < 10; i += 1) {
    const a = -Math.PI / 2 + (i * Math.PI) / 5;
    const k = i % 2 ? r : R;
    pts.push([cx + Math.cos(a) * k, cy + Math.sin(a) * k]);
  }
  let out = "";
  for (let i = 0; i < 10; i += 1) {
    const a = pts[i];
    const b = pts[(i + 1) % 10];
    if (!a || !b) {
      continue;
    }
    const midX = (a[0] + b[0]) / 2;
    const lightSide = (midX < cx + 1.5 && i % 2 === 1) || (i % 2 === 0 && midX < cx);
    const fillCol = lightSide ? "#f7d67e" : i % 2 ? "#c98f2b" : "#e0ad46";
    out += `<path d="M${cx} ${cy}L${a[0].toFixed(2)} ${a[1].toFixed(2)}L${b[0].toFixed(2)} ${b[1].toFixed(2)}Z" fill="${fillCol}"/>`;
  }
  return out;
}

export const FX_AWARD_ICONS: Readonly<Record<string, string>> = {
  stars: `<svg viewBox="0 0 24 24">${starFacets()}</svg>`,
  seals:
    '<svg viewBox="0 0 24 24"><rect x="3" y="3" width="18" height="18" rx="3.2" fill="#c9952f"/><path d="M3 6.2A3.2 3.2 0 0 1 6.2 3H21v0L3 21z" fill="#e8bd5c" opacity=".55"/><rect x="5.4" y="5.4" width="13.2" height="13.2" rx="1.6" fill="none" stroke="#fbe7b0" stroke-width="1.1"/><text x="12" y="16.1" text-anchor="middle" font-size="9.6" font-weight="900" fill="#5c3a0c" font-family="Songti SC, STSong, serif">印</text></svg>',
  shards:
    '<svg viewBox="0 0 24 24"><path d="M12 2l7.5 6.2L12 22 4.5 8.2z" fill="#7d68e8"/><path d="M12 2l7.5 6.2H4.5z" fill="#b9a9ff"/><path d="M12 2L8.6 8.2 12 22z" fill="#9c8af5"/><path d="M12 2l3.4 6.2L12 22z" fill="#6a55d6"/><path d="M4.5 8.2h15" stroke="#e6deff" stroke-width=".7"/></svg>',
  badge:
    '<svg viewBox="0 0 24 24"><path d="M12 2.5l9.5 9.5-9.5 9.5L2.5 12z" fill="none" stroke="currentColor" stroke-width="1.5"/><path d="M12 7.5l4.5 4.5-4.5 4.5L7.5 12z" fill="currentColor"/></svg>',
};

export const FX_KIND_COLOR: Readonly<Record<string, string>> = {
  stars: "#d9a23c",
  seals: "#c9952f",
  shards: "#7d68e8",
  levelup: "#DB1F74",
  awaken: "#e2589a",
  capture: "#3f8c80",
  node: "#d9a23c",
  boss: "#b5122c",
  rank: "#5266e0",
  chest: "#a8742f",
  gift: "#DB1F74",
  form: "#DB1F74",
  item: "#7d68e8",
};

export const FX_AWARD_PAL: Readonly<Record<string, string[]>> = {
  stars: ["#ffd36e", "#ff8fc0", "#fff4d6"],
  seals: ["#ffd25e", "#c8902a", "#fff1c2"],
  shards: ["#b9a8ff", "#7fd3ff", "#ffffff"],
};

export const FX_UNIT: Readonly<Record<string, string>> = {
  stars: "星星",
  seals: "金印",
  shards: "碎片",
};

export const FX_KIND_TEXT: Readonly<Record<string, string>> = {
  levelup: "亲密度升级",
  awaken: "觉醒",
  capture: "收服错题怪",
  node: "点亮新节点",
  boss: "巴别兽受创",
  rank: "段位提升",
  chest: "委托宝箱",
  gift: "碧琪的小礼物",
  form: "新形态",
  item: "新物品",
};

export interface FxAwardParts {
  num: number | null;
  unit: string;
  title: string;
}

export function computeAwardParts(award: FxAward): FxAwardParts {
  const n = Math.max(0, Math.round(Number(award.amount) || 0));
  const unit = FX_UNIT[award.kind];
  if (unit) {
    return { num: n, unit, title: `+${n} ${unit}` };
  }
  const kindLabel = FX_KIND_TEXT[award.kind];
  const t =
    award.reason && award.kind !== "levelup" && award.kind !== "awaken"
      ? kindLabel || award.reason
      : kindLabel || award.reason || "奖励";
  return {
    num: null,
    unit: "",
    title: award.kind === "levelup" && n ? `${t} · Lv.${n}` : t,
  };
}

export function paperToneNorm(rgb: RgbTuple, pal: readonly RgbTuple[], lightEl: boolean): RgbTuple {
  const sat = (c: RgbTuple) => Math.max(c[0], c[1], c[2]) - Math.min(c[0], c[1], c[2]);
  const lum = (c: RgbTuple) => 0.299 * c[0] + 0.587 * c[1] + 0.114 * c[2];
  const vivid = pal.reduce((a, b) => (sat(b) > sat(a) ? b : a), pal[0] ?? ([1, 1, 1] as RgbTuple));
  const factor = Math.min(1, 0.42 / Math.max(0.05, lum(vivid)));
  const target: RgbTuple =
    sat(vivid) < 0.12
      ? [0.78, 0.13, 0.4]
      : [vivid[0] * factor, vivid[1] * factor, vivid[2] * factor];
  const l = lum(rgb);
  const k = lightEl ? 0.8 : 0.96;
  const w = clamp((l - 0.6) / 0.3, 0, 1) * (lightEl ? 0.85 : 0.3);
  return [
    clamp((l + (rgb[0] - l) * 1.45) * k * (1 - w) + target[0] * w, 0, 1),
    clamp((l + (rgb[1] - l) * 1.45) * k * (1 - w) + target[1] * w, 0, 1),
    clamp((l + (rgb[2] - l) * 1.45) * k * (1 - w) + target[2] * w, 0, 1),
  ];
}

export function sealPointForGeo(geo: CineGeo, W: number, H: number): Point2D {
  const dx = W * 0.78 - (W / 2 + geo.c[0] * H);
  return { x: W * 0.78, y: H / 2 - geo.c[1] * H + dx * Math.tan(geo.theta) * -1 };
}

type FieldUiEntry =
  | [FxFieldName, string, "range", string, null?, number?]
  | [FxFieldName, string, "toggle", string]
  | [FxFieldName, string, "seg", string, Array<[string | number, string]>];

export const FX_FIELD_UI: readonly FieldUiEntry[] = [
  ["density", "粒子密度", "range", "命中、奖励、大招里粒子的多少。"],
  ["bloom", "辉光", "range", "发光粒子和过场的光晕强度。"],
  ["dof", "景深", "toggle", "过场和立体书背景虚化。"],
  ["shake", "震屏", "range", "暴击、盖章、Boss 受击时画面抖动的幅度。"],
  ["hitstop", "顿帧", "toggle", "暴击瞬间停顿 60–90 毫秒，打击更有分量。"],
  [
    "cine",
    "全屏过场",
    "seg",
    "大招、觉醒、Boss 结算的全屏动画。",
    [
      ["full", "完整"],
      ["short", "简短"],
      ["off", "关"],
    ],
  ],
  ["biqi", "碧琪动画", "toggle", "营地和战斗里碧琪的待机动作。"],
  [
    "book",
    "立体书",
    "seg",
    "地图用 3D 立体书还是平面版。",
    [
      ["3d", "3D"],
      ["flat", "平面"],
    ],
  ],
  [
    "fps",
    "帧率上限",
    "seg",
    "",
    [
      [30, "30"],
      [60, "60"],
      [0, "不限"],
    ],
  ],
  ["res", "渲染分辨率", "range", "特效画面的清晰度（50–100%）。", null, 0.5],
  ["volume", "音效音量", "range", "游戏音效的音量（学习音效关掉时不出声）。"],
];

interface ParticleSystem {
  mesh: ThreeMeshLike;
  arrays: Record<string, ThreeAttributeLike>;
  head: number;
  dirty: Array<[number, number]>;
}

interface ActiveCine {
  preset: FxPresetId;
  t: number;
  dur: number;
  opts: FxCinematicOptions;
  geo: CineGeo;
  pal: string[];
  particle: string;
  fired: Set<string>;
  done: (skipped?: boolean) => void;
}

interface ShakeState {
  power: number;
  start: number;
  ms: number;
  x: number;
  y: number;
}

interface StoredRawSettings {
  tier?: string;
  custom?: Record<string, unknown>;
}

interface AudioState {
  ctx: AudioContext | null;
  master: GainNode | null;
  wet: GainNode | null;
  gesture: boolean;
}

interface VoiceParams {
  type?: OscillatorType;
  freq?: number;
  to?: number;
  at?: number;
  dur?: number;
  level?: number;
  partials?: number[];
  wet?: number;
  attack?: number;
}

interface NoiseParams {
  at?: number;
  dur?: number;
  level?: number;
  freq?: number;
  q?: number;
  type?: BiquadFilterType;
  wet?: number;
}

interface SweepParams {
  at?: number;
  dur?: number;
  from?: number;
  to?: number;
  level?: number;
  q?: number;
  type?: BiquadFilterType;
  wet?: number;
  rise?: boolean;
}

function getWebAudioCtor(winRef: Window | undefined): (new () => AudioContext) | null {
  if (!winRef) {
    return null;
  }
  const rec = winRef as unknown as Record<string, unknown>;
  const ctor = rec.AudioContext ?? rec.webkitAudioContext;
  return typeof ctor === "function" ? (ctor as new () => AudioContext) : null;
}

export function createStudyGameFx(options: StudyGameFxOptions = {}): StudyGameFxEngine {
  const doc = options.document ?? (typeof document !== "undefined" ? document : undefined);
  const winRef = options.window ?? (typeof window !== "undefined" ? window : undefined);
  const storage =
    options.storage ?? (typeof localStorage !== "undefined" ? localStorage : undefined);
  const baseUrl =
    options.baseUrl ??
    (winRef?.location?.href ? new URL(".", winRef.location.href).href : "http://localhost/");
  const sigApi = () => options.getSig?.() ?? options.sig ?? null;
  const sigOf = (form: string | FxFormMeta | null | undefined): SigMotifId | null =>
    sigApi()?.of(form) ?? null;

  let forcedTier: FxTierId | "" = "";
  let memoRaw: StoredRawSettings | null = null;
  const cleanups: Array<() => void> = [];
  const formTimbreMap: Record<string, string> = {};
  const sceneFactories = new Map<string, FxSceneFactory>();
  const textures = new Map<string, Promise<ThreeTextureLike | null>>();
  const played = new Set<string>();
  const hitstopPaused = new Set<Animation>();
  let awardQueue: Promise<boolean> = Promise.resolve(true);

  const stats: {
    frames: number;
    rafActive: boolean;
    lastFrameAt: number;
    contexts: number;
    fallback: boolean;
    fallbackReason?: string;
    contextLost?: boolean;
    frameTimes: number[];
  } = {
    frames: 0,
    rafActive: false,
    lastFrameAt: 0,
    contexts: 0,
    fallback: false,
    frameTimes: [],
  };

  const st: {
    THREE: ThreeLike | null;
    loading: Promise<ThreeLike | null> | null;
    renderer: ThreeRendererLike | null;
    canvas: HTMLCanvasElement | null;
    layer: HTMLDivElement | null;
    w: number;
    h: number;
    dpr: number;
    raf: number;
    inFrame: boolean;
    last: number;
    time: number;
    timeScale: number;
    hitUntil: number;
    aliveUntil: number;
    meshes: Partial<Record<"normal" | "add", ParticleSystem>>;
    scene: ThreeSceneLike | null;
    camera: unknown;
    cineMat: ThreeMaterialLike | null;
    cineQuad: ThreeMeshLike | null;
    cine: ActiveCine | null;
    cineQueue: Promise<unknown>;
    active: FxSceneHandle | null;
    composer: ThreeComposerLike | null;
    bloomPass: unknown;
    outputPass: unknown;
    renderPass: ThreeRenderPassLike | null;
    addons: Promise<ThreeAddonsLike | null> | null;
    hidden: boolean;
    lastDraw: number;
    shake: ShakeState | null;
    warmed: boolean;
  } = {
    THREE: null,
    loading: null,
    renderer: null,
    canvas: null,
    layer: null,
    w: 1,
    h: 1,
    dpr: 1,
    raf: 0,
    inFrame: false,
    last: 0,
    time: 0,
    timeScale: 1,
    hitUntil: 0,
    aliveUntil: 0,
    meshes: {},
    scene: null,
    camera: null,
    cineMat: null,
    cineQuad: null,
    cine: null,
    cineQueue: Promise.resolve(),
    active: null,
    composer: null,
    bloomPass: null,
    outputPass: null,
    renderPass: null,
    addons: null,
    hidden: false,
    lastDraw: 0,
    shake: null,
    warmed: false,
  };

  const audio: AudioState = {
    ctx: null,
    master: null,
    wet: null,
    gesture: Boolean(options.audioGesture),
  };

  const rand = (a: number, b: number) => a + Math.random() * (b - a);
  const pick = <T>(list: readonly T[]): T => list[Math.floor(Math.random() * list.length)] as T;
  const wait = (ms: number) =>
    new Promise<void>((resolve) => {
      setTimeout(resolve, ms);
    });

  function readStored(): StoredRawSettings {
    if (memoRaw) {
      return memoRaw;
    }
    try {
      const raw = JSON.parse(storage?.getItem(GAMEFX_STORAGE_KEY) || "null") as unknown;
      if (raw && typeof raw === "object") {
        return raw as StoredRawSettings;
      }
    } catch {
      // Default to cinematic tier when storage cannot be parsed.
    }
    return {};
  }

  function reducedMotion(): boolean {
    try {
      if (storage?.getItem(MOTION_STORAGE_KEY) === "1") {
        return true;
      }
    } catch {
      // Ignore storage read failures.
    }
    return Boolean(doc?.documentElement?.hasAttribute("data-pinkie-reduce-motion"));
  }

  function settings(): FxSettings {
    const raw = readStored();
    const tier: FxTierId = forcedTier || (isFxTierId(raw.tier) ? raw.tier : "cinematic");
    const out: FxSettings = { ...FX_TIERS[tier], tier, custom: {}, reduced: false };
    if (!forcedTier && raw.custom) {
      for (const f of FX_FIELDS) {
        const v = sanitizeFxField(f, raw.custom[f]);
        if (v !== undefined && v !== FX_TIERS[tier][f]) {
          (out as unknown as Record<string, unknown>)[f] = v;
          (out.custom as Record<string, unknown>)[f] = v;
        }
      }
    }
    if (reducedMotion()) {
      Object.assign(out, FX_TIERS.quiet, { tier: "quiet" as const, custom: {}, reduced: true });
    }
    out.label = FX_TIERS[out.tier].label;
    return out;
  }

  function dispatchSettings(): void {
    winRef?.dispatchEvent(new CustomEvent("pinkie:gamefx-settings", { detail: settings() }));
  }

  function save(next: StoredRawSettings): void {
    try {
      storage?.setItem(GAMEFX_STORAGE_KEY, JSON.stringify(next));
      memoRaw = null;
    } catch {
      memoRaw = next;
    }
    applySettings();
    dispatchSettings();
  }

  function setTier(tier: FxTierId): FxSettings {
    if (!isFxTierId(tier)) {
      return settings();
    }
    save({ tier, custom: {} });
    return settings();
  }

  function setCustom(field: FxFieldName, value: unknown): FxSettings {
    const raw = readStored();
    const tier: FxTierId = isFxTierId(raw.tier) ? raw.tier : "cinematic";
    const v = sanitizeFxField(field, value);
    if (v === undefined) {
      return settings();
    }
    save({ tier, custom: { ...raw.custom, [field]: v } });
    return settings();
  }

  function layer(): HTMLDivElement {
    if (st.layer?.isConnected) {
      return st.layer;
    }
    if (!doc) {
      throw new Error("StudyGameFx requires a document");
    }
    const n = doc.createElement("div");
    n.className = "pk-gamefx-layer";
    n.setAttribute("aria-hidden", "true");
    doc.body.append(n);
    st.layer = n;
    return n;
  }

  function loadThree(): Promise<ThreeLike | null> {
    if (st.THREE) {
      return Promise.resolve(st.THREE);
    }
    if (stats.fallback) {
      return Promise.resolve(null);
    }
    if (!st.loading) {
      st.loading = (async () => {
        try {
          if (!options.loadThree) {
            throw new Error("three loader not configured");
          }
          const THREE = await options.loadThree();
          if (!THREE) {
            throw new Error("three module unavailable");
          }
          if (doc) {
            const probe = doc.createElement("canvas");
            const gl = probe.getContext("webgl2", { failIfMajorPerformanceCaveat: false });
            if (!gl) {
              throw new Error("no webgl2");
            }
            gl.getExtension("WEBGL_lose_context")?.loseContext();
          }
          st.THREE = THREE;
          return THREE;
        } catch (error: unknown) {
          stats.fallback = true;
          stats.fallbackReason = error instanceof Error ? error.message : String(error);
          return null;
        }
      })();
    }
    return st.loading;
  }

  function loadAddons(): Promise<ThreeAddonsLike | null> {
    if (!st.addons) {
      st.addons = options.loadAddons
        ? options.loadAddons().catch(() => null)
        : Promise.resolve(null);
    }
    return st.addons;
  }

  function makeSystem(THREE: ThreeLike, add: boolean): ParticleSystem {
    const g = new THREE.InstancedBufferGeometry();
    g.setAttribute(
      "position",
      new THREE.BufferAttribute(
        new Float32Array([-0.5, -0.5, 0, 0.5, -0.5, 0, 0.5, 0.5, 0, -0.5, 0.5, 0]),
        3,
      ),
    );
    g.setIndex([0, 1, 2, 0, 2, 3]);
    const attrs: Record<string, number> = {
      aP0: 2,
      aVel: 2,
      aAcc: 2,
      aTime: 4,
      aColor: 3,
      aMot: 4,
      aRot: 4,
      aExt: 4,
    };
    const arrays: Record<string, ThreeAttributeLike> = {};
    for (const [name, size] of Object.entries(attrs)) {
      const a = new THREE.InstancedBufferAttribute(new Float32Array(MAX_PARTICLES * size), size);
      a.setUsage?.(THREE.DynamicDrawUsage);
      g.setAttribute(name, a);
      arrays[name] = a;
    }
    const timeAttr = arrays.aTime;
    if (timeAttr) {
      for (let i = 0; i < MAX_PARTICLES; i += 1) {
        timeAttr.array[i * 4 + 1] = -1;
      }
    }
    g.instanceCount = MAX_PARTICLES;
    const m = new THREE.ShaderMaterial({
      vertexShader: FX_PARTICLE_VS,
      fragmentShader: FX_PARTICLE_FS,
      transparent: true,
      depthTest: false,
      depthWrite: false,
      side: THREE.DoubleSide,
      uniforms: {
        uTime: { value: 0 },
        uRes: { value: new THREE.Vector2(1, 1) },
        uShake: { value: new THREE.Vector2() },
        uGlow: { value: 1 },
        uAdd: { value: add ? 1 : 0 },
        uDark: { value: 0 },
      },
      blending: THREE.CustomBlending,
      blendSrc: THREE.OneFactor,
      blendDst: THREE.OneMinusSrcAlphaFactor,
      blendSrcAlpha: THREE.OneFactor,
      blendDstAlpha: THREE.OneMinusSrcAlphaFactor,
      premultipliedAlpha: true,
    });
    m.index0AttributeName = "position";
    const mesh = new THREE.Mesh(g, m);
    mesh.frustumCulled = false;
    mesh.renderOrder = add ? 3 : 2;
    return { mesh, arrays, head: 0, dirty: [] };
  }

  async function ensure(): Promise<boolean> {
    if (st.renderer) {
      return true;
    }
    const THREE = await loadThree();
    if (!THREE || !doc) {
      return false;
    }
    if (st.renderer) {
      return true;
    }
    try {
      const canvas = doc.createElement("canvas");
      canvas.className = "pk-gamefx-canvas";
      const renderer = new THREE.WebGLRenderer({
        canvas,
        alpha: true,
        antialias: false,
        premultipliedAlpha: true,
        powerPreference: "high-performance",
      });
      renderer.setClearColor(0x000000, 0);
      renderer.autoClear = false;
      renderer.outputColorSpace = THREE.LinearSRGBColorSpace;
      canvas.addEventListener(
        "webglcontextlost",
        (event) => {
          event.preventDefault();
          stats.contextLost = true;
        },
        false,
      );
      st.renderer = renderer;
      st.canvas = canvas;
      stats.contexts = 1;
      st.scene = new THREE.Scene();
      st.camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
      st.meshes.normal = makeSystem(THREE, false);
      st.meshes.add = makeSystem(THREE, true);
      st.scene.add(st.meshes.normal.mesh, st.meshes.add.mesh);
      const V2 = () => new THREE.Vector2();
      st.cineMat = new THREE.ShaderMaterial({
        vertexShader: FX_CINE_VS,
        fragmentShader: FX_CINE_FS,
        depthTest: false,
        depthWrite: false,
        transparent: true,
        blending: THREE.CustomBlending,
        blendSrc: THREE.OneFactor,
        blendDst: THREE.OneMinusSrcAlphaFactor,
        blendSrcAlpha: THREE.OneFactor,
        blendDstAlpha: THREE.OneMinusSrcAlphaFactor,
        premultipliedAlpha: true,
        uniforms: {
          uT: { value: 0 },
          uTime: { value: 0 },
          uPreset: { value: 0 },
          uDur: { value: 1.8 },
          uRes: { value: new THREE.Vector2(1, 1) },
          uC0: { value: new THREE.Color() },
          uC1: { value: new THREE.Color() },
          uC2: { value: new THREE.Color() },
          uArt: { value: null },
          uArtOk: { value: 0 },
          uArtAspect: { value: 1 },
          uArtScale: { value: 1 },
          uFocus: { value: V2() },
          uDof: { value: 0 },
          uFade: { value: 1 },
          uTheta: { value: 0 },
          uH0: { value: 0.2 },
          uBc: { value: V2() },
        },
      });
      st.cineQuad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), st.cineMat);
      st.cineQuad.frustumCulled = false;
      st.cineQuad.renderOrder = 0;
      st.cineQuad.visible = false;
      st.scene.add(st.cineQuad);
      layer().append(canvas);
      resize();
      applySettings();
      const onResize = () => resize();
      winRef?.addEventListener("resize", onResize);
      cleanups.push(() => winRef?.removeEventListener("resize", onResize));
      const idle = winRef?.requestIdleCallback;
      if (typeof idle === "function") {
        idle(() => {
          void warm();
        });
      } else {
        const timer = setTimeout(() => {
          void warm();
        }, 200);
        cleanups.push(() => clearTimeout(timer));
      }
      return true;
    } catch (error: unknown) {
      stats.fallback = true;
      stats.fallbackReason = error instanceof Error ? error.message : String(error);
      return false;
    }
  }

  function resize(): void {
    if (!st.renderer || !st.canvas) {
      return;
    }
    const s = settings();
    const host = st.active?.host;
    const rect = host
      ? host.getBoundingClientRect()
      : { width: winRef?.innerWidth || 1280, height: winRef?.innerHeight || 720 };
    st.w = Math.max(1, Math.round(rect.width));
    st.h = Math.max(1, Math.round(rect.height));
    st.dpr = (winRef?.devicePixelRatio || 1) * s.res;
    st.renderer.setPixelRatio(st.dpr);
    st.renderer.setSize(st.w, st.h, false);
    st.canvas.style.width = `${st.w}px`;
    st.canvas.style.height = `${st.h}px`;
    for (const sys of Object.values(st.meshes)) {
      if (sys) {
        (sys.mesh.material.uniforms.uRes?.value as ThreeVector2Like | undefined)?.set(st.w, st.h);
      }
    }
    (st.cineMat?.uniforms.uRes?.value as ThreeVector2Like | undefined)?.set(st.w, st.h);
    st.composer?.setSize(st.w, st.h);
    st.composer?.setPixelRatio?.(st.dpr);
    st.active?.instance?.resize?.(st.w, st.h);
    draw();
  }

  function applySettings(): void {
    const s = settings();
    if (doc?.documentElement) {
      doc.documentElement.dataset.pinkieGamefx = s.tier;
      doc.documentElement.toggleAttribute(
        "data-pinkie-gamefx-flat",
        s.book === "flat" || stats.fallback,
      );
    }
    if (!st.renderer) {
      return;
    }
    for (const sys of Object.values(st.meshes)) {
      if (sys?.mesh.material.uniforms.uGlow) {
        sys.mesh.material.uniforms.uGlow.value = 0.35 + s.bloom * 0.65;
      }
    }
    resize();
  }

  function want(): boolean {
    return Boolean(
      st.time < st.aliveUntil ||
      st.cine ||
      performance.now() < st.hitUntil ||
      st.shake ||
      st.active?.instance?.animating?.() ||
      sigApi()?.alive(),
    );
  }

  function kick(): void {
    if (st.raf || st.inFrame || st.hidden || doc?.hidden || !st.renderer || !winRef) {
      return;
    }
    st.last = performance.now();
    stats.rafActive = true;
    st.raf = winRef.requestAnimationFrame(frame);
  }

  function frame(now: number): void {
    st.raf = 0;
    st.inFrame = true;
    try {
      tick(now);
    } finally {
      st.inFrame = false;
    }
  }

  function tick(now: number): void {
    if (doc?.hidden) {
      stats.rafActive = false;
      return;
    }
    const s = settings();
    const cap = s.fps ? 1000 / s.fps : 0;
    if (cap && now - st.lastDraw < cap - 1.5 && winRef) {
      st.raf = winRef.requestAnimationFrame(frame);
      return;
    }
    const dt = Math.min(0.05, Math.max(0, (now - st.last) / 1000)) * st.timeScale;
    st.last = now;
    st.lastDraw = now;
    const frozen = now < st.hitUntil;
    if (!frozen) {
      st.time += dt;
    }
    stats.frames += 1;
    stats.lastFrameAt = now;
    stats.frameTimes.push(now);
    if (stats.frameTimes.length > 600) {
      stats.frameTimes.splice(0, 300);
    }
    if (st.cine) {
      stepCine(dt, frozen);
    }
    if (st.shake) {
      const k = st.shake;
      const e = (now - k.start) / k.ms;
      if (e >= 1) {
        st.shake = null;
      } else {
        const amp = k.power * (1 - e) * (1 - e);
        k.x = (Math.random() * 2 - 1) * amp;
        k.y = (Math.random() * 2 - 1) * amp;
      }
    }
    if (!frozen) {
      st.active?.instance?.update?.(dt, st.time);
    }
    draw();
    try {
      sigApi()?.frame(st.time, st.cine, s.density);
    } catch {
      // Signature overlay errors must not disrupt the FX engine.
    }
    if (want() && winRef) {
      st.raf = winRef.requestAnimationFrame(frame);
    } else {
      stats.rafActive = false;
      draw();
      hideCanvasIfIdle();
    }
  }

  function flush(sys: ParticleSystem): void {
    for (const [start, count] of sys.dirty) {
      for (const a of Object.values(sys.arrays)) {
        a.addUpdateRange(start * a.itemSize, count * a.itemSize);
      }
    }
    if (sys.dirty.length) {
      for (const a of Object.values(sys.arrays)) {
        a.needsUpdate = true;
      }
    }
    sys.dirty.length = 0;
  }

  function themeDark(): boolean {
    const rootEl = doc?.documentElement;
    if (!rootEl) {
      return false;
    }
    return rootEl.dataset.themeMode === "dark" || rootEl.hasAttribute("data-pinkie-night");
  }

  function draw(): void {
    const r = st.renderer;
    if (!r || !st.scene || !st.canvas) {
      return;
    }
    const T = st.time;
    const dark = st.cine
      ? st.cine.preset === "ink"
        ? 0
        : 1
      : st.active?.instance?.opaque
        ? 1
        : themeDark()
          ? 1
          : 0;
    for (const sys of Object.values(st.meshes)) {
      if (!sys) {
        continue;
      }
      flush(sys);
      const u = sys.mesh.material.uniforms;
      if (u.uTime) {
        u.uTime.value = T;
      }
      if (u.uDark) {
        u.uDark.value = dark;
      }
      (u.uShake?.value as ThreeVector2Like | undefined)?.set(st.shake?.x || 0, st.shake?.y || 0);
    }
    const useComposer = Boolean(
      st.composer && (st.cine || st.active?.instance?.opaque) && settings().bloom >= 0.6,
    );
    r.setRenderTarget(null);
    r.clear();
    if (st.active?.instance?.render && !st.cine) {
      st.active.instance.render(r, { composer: useComposer ? st.composer : null });
    }
    if (useComposer && st.composer && st.renderPass) {
      st.renderPass.scene = st.scene;
      st.renderPass.camera = st.camera;
      st.composer.render();
    } else {
      r.render(st.scene, st.camera);
    }
    st.canvas.dataset.live = "1";
  }

  function hideCanvasIfIdle(): void {
    if (st.canvas && !st.active && !st.cine) {
      st.canvas.dataset.live = "0";
    }
  }

  function colorOf(THREE: ThreeLike, hexStr: string): RgbTuple {
    const c = new THREE.Color(hexStr).convertLinearToSRGB();
    return [c.r, c.g, c.b];
  }

  function targetPoint(target: FxTarget): Point2D {
    if (!target) {
      return { x: (winRef?.innerWidth || 1280) / 2, y: (winRef?.innerHeight || 720) / 2 };
    }
    if (typeof Element !== "undefined" && target instanceof Element) {
      const r = target.getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2, rect: r };
    }
    const pt = target as Point2D;
    return { x: Number(pt.x) || 0, y: Number(pt.y) || 0 };
  }

  function localPoint(pt: Point2D): Point2D {
    if (!st.active?.host) {
      return pt;
    }
    const r = st.active.host.getBoundingClientRect();
    return { ...pt, x: pt.x - r.left, y: pt.y - r.top };
  }

  function rr(v: FxRange | undefined): number {
    return Array.isArray(v) ? rand(v[0], v[1]) : v || 0;
  }

  function paletteOf(list: string[] | RgbTuple[] | undefined): RgbTuple[] {
    if (!st.THREE) {
      return [[1, 1, 1]];
    }
    const src = list?.length ? list : FX_KINDS.sparkle.pal;
    if (Array.isArray(src[0])) {
      return (src as RgbTuple[]).slice(0, 4);
    }
    const THREE = st.THREE;
    return (src as string[]).slice(0, 4).map((c) => colorOf(THREE, c));
  }

  function onPaper(): boolean {
    return !st.cine && !st.active?.instance?.opaque && !themeDark();
  }

  function pickColor(c: FxColorRef, pal: RgbTuple[]): RgbTuple {
    if (typeof c === "number") {
      return pal[c % pal.length] ?? [1, 1, 1];
    }
    if (c === "h") {
      const p = pal[0] ?? [1, 1, 1];
      return [p[0] + (1 - p[0]) * 0.6, p[1] + (1 - p[1]) * 0.6, p[2] + (1 - p[2]) * 0.6];
    }
    if (c === "w") {
      return [1, 1, 1];
    }
    return st.THREE ? colorOf(st.THREE, c) : [1, 1, 1];
  }

  interface InternalPlayOptions extends Omit<FxPlayOptions, "pal"> {
    count: number;
    pal: RgbTuple[];
  }

  function emitLayer(l: FxLayerSpec, origin: Point2D, o: InternalPlayOptions): number {
    const sys = st.meshes[FX_LIGHT_ELEMENTS.has(l.e) && !l.normal ? "add" : "normal"];
    if (!sys) {
      return 0;
    }
    const single = FX_POINT_ELEMENTS.has(l.e) && l.n <= 2;
    const n = single ? l.n : Math.round(l.n * o.count);
    if (n <= 0) {
      return 0;
    }
    const a = sys.arrays;
    const start = sys.head;
    let longest = 0;
    const pattern: FxPattern = FX_POINT_ELEMENTS.has(l.e)
      ? "point"
      : l.pattern || o.pattern || "radial";
    const to = o.to ? localPoint(targetPoint(o.to)) : null;
    const paper = onPaper();
    const lightEl = FX_LIGHT_ELEMENTS.has(l.e);

    for (let i = 0; i < n; i += 1) {
      const j = sys.head;
      sys.head = (sys.head + 1) % MAX_PARTICLES;
      let x = origin.x;
      let y = origin.y;
      let vx = 0;
      let vy = 0;
      let ax = 0;
      let ay = l.g * (o.gravity ?? 1);
      let drag = l.drag;
      let turb: Vec2Tuple = l.turb;
      let life = rr(l.life) * (o.lifeScale || 1);
      let born =
        st.time + (o.delay || 0) + rr(l.delay) + (o.stagger ? Math.random() * o.stagger : 0);
      const sp = rr(l.sp) * (o.power ?? 1);
      let th = Math.random() * Math.PI * 2;
      if (pattern === "point") {
        if (l.e === E.ARC) {
          th = Math.random() * Math.PI * 2;
        }
      } else if (pattern === "fountain") {
        th = -Math.PI / 2 + rand(-0.5, 0.5) * (o.spread ?? 1);
        vx = Math.cos(th) * sp;
        vy = Math.sin(th) * sp * 1.15;
      } else if (pattern === "rain") {
        x = rand(-40, st.w + 40);
        y = rand(-st.h * 0.2, -20);
        vx = rand(-40, 40) + (o.wind || 0);
        vy = rand(0.5, 1) * sp + 200;
        ay = Math.abs(ay) + 160;
        drag = 0.3;
        born = st.time + (o.delay || 0) + Math.random() * (o.window ?? 1.2);
        life = Math.max(life, (st.h + 80) / Math.max(160, vy));
      } else if (pattern === "ring") {
        th = (i / n) * Math.PI * 2 + rand(-0.05, 0.05);
        vx = Math.cos(th) * sp;
        vy = Math.sin(th) * sp;
        ay *= 0.15;
        if (o.radius) {
          x += Math.cos(th) * o.radius;
          y += Math.sin(th) * o.radius;
        }
      } else if (pattern === "spray") {
        th = (o.angle ?? 0) + rand(-1, 1) * (o.spread ?? 0.35);
        vx = Math.cos(th) * sp;
        vy = Math.sin(th) * sp;
      } else if (pattern === "stream" && to) {
        const T = o.travel || 0.55;
        const dx = to.x - x;
        const dy = to.y - y;
        const dist = Math.max(1, Math.hypot(dx, dy));
        const bend = ((i % 2 ? 1 : -1) * rand(0.25, 1) * dist * 2.6) / (T * T);
        ax = (-dy / dist) * bend;
        ay = (dx / dist) * bend;
        vx = (dx - 0.5 * ax * T * T) / T;
        vy = (dy - 0.5 * ay * T * T) / T;
        drag = 0;
        turb = [0, 0];
        life = T * rand(0.97, 1);
        born = st.time + (o.delay || 0) + (i / n) * 0.18;
      } else {
        const k = Math.sqrt(Math.random());
        vx = Math.cos(th) * sp * k;
        vy = Math.sin(th) * sp * k - (ay > 0 ? sp * 0.3 : 0);
      }
      if (o.rect) {
        x = o.rect.left + Math.random() * o.rect.width;
        y = o.rect.top + Math.random() * o.rect.height;
      }
      const size = rr(l.size) * (o.size || 1);
      const aspect = rr(l.aspect) || 1;
      const angle0 = l.alignV
        ? Math.atan2(vy, vx)
        : l.e === E.CRESCENT
          ? (o.angle ?? rand(-1.1, -0.4))
          : th;
      const spin = l.alignV ? 0 : rr(l.spin);
      const tumble = rr(l.tumble) * (Math.random() < 0.5 ? -1 : 1);
      const colorRef = l.c[Math.floor(Math.random() * l.c.length)] ?? 0;
      const c0 = pickColor(colorRef, o.pal);
      const c = paper ? paperToneNorm(c0, o.pal, lightEl) : c0;
      a.aP0?.array.set([x, y], j * 2);
      a.aVel?.array.set([vx, vy], j * 2);
      a.aAcc?.array.set([ax, ay], j * 2);
      a.aTime?.array.set([born, life, l.e, size], j * 4);
      a.aColor?.array.set(c, j * 3);
      a.aMot?.array.set(
        [drag, (turb[0] || 0) * rand(0.4, 1), (turb[1] || 0) * rand(0.6, 1.4), l.stretch || 0],
        j * 4,
      );
      a.aRot?.array.set([angle0, spin, l.grow || 0, Math.random()], j * 4);
      a.aExt?.array.set([aspect, tumble, l.squash ?? 1, l.int ?? 1], j * 4);
      longest = Math.max(longest, born - st.time + life);
    }
    if (start + n <= MAX_PARTICLES) {
      sys.dirty.push([start, n]);
    } else {
      sys.dirty.push([start, MAX_PARTICLES - start]);
      sys.dirty.push([0, (start + n) % MAX_PARTICLES]);
    }
    st.aliveUntil = Math.max(st.aliveUntil, st.time + longest);
    return n;
  }

  function play(layers: readonly FxLayerSpec[], origin: Point2D, opts: FxPlayOptions = {}): number {
    const s = settings();
    const scale =
      (opts.scale ?? 1) *
      (opts.count ? clamp(opts.count / 60, 0.2, 3) : 1) *
      (opts.ignoreDensity ? 1 : s.density);
    const o: InternalPlayOptions = {
      ...opts,
      count: scale,
      pal: paletteOf(opts.pal || opts.palette),
    };
    let n = 0;
    for (const l of layers) {
      n += emitLayer(l, origin, o);
    }
    return n;
  }

  function hiddenOrQuiet(): boolean {
    return Boolean(doc?.hidden) || settings().density <= 0;
  }

  function showCanvas(): void {
    if (st.canvas) {
      if (!st.active && st.canvas.parentElement !== layer()) {
        layer().append(st.canvas);
      }
      st.canvas.dataset.live = "1";
    }
  }

  async function begin(): Promise<boolean | null> {
    if (hiddenOrQuiet()) {
      return false;
    }
    if (!(await ensure())) {
      return null;
    }
    showCanvas();
    return true;
  }

  function resolveKind(kind: string): FxKindSpec {
    if (Object.hasOwn(FX_KINDS, kind)) {
      return FX_KINDS[kind as FxKindId];
    }
    return FX_KINDS.sparkle;
  }

  function resolveHit(name: string): FxHitSpec {
    if (Object.hasOwn(FX_HITS, name)) {
      return FX_HITS[name as FxHitId];
    }
    return FX_HITS.sparkle;
  }

  function domBurst(kind: string, at?: FxTarget, opts: FxPlayOptions = {}): number {
    if (!doc) {
      return 0;
    }
    const pt = targetPoint(at);
    const s = settings();
    if (s.density <= 0) {
      return 0;
    }
    const spec = resolveKind(kind);
    const n = Math.max(4, Math.round(10 * s.density * (opts.scale || 1)));
    const host = layer();
    const pal = opts.palette?.length ? opts.palette : spec.pal;
    for (let i = 0; i < n; i += 1) {
      const d = doc.createElement("i");
      d.className = "pk-gamefx-dot";
      d.style.left = `${pt.x}px`;
      d.style.top = `${pt.y}px`;
      d.style.setProperty("--c", pick(pal));
      const th = Math.random() * Math.PI * 2;
      const r = rand(40, 120) * (opts.power || 1);
      host.append(d);
      if (typeof d.animate === "function") {
        const anim = d.animate(
          [
            { transform: "translate(-50%,-50%) scale(1)", opacity: 1 },
            {
              transform: `translate(calc(-50% + ${Math.cos(th) * r}px), calc(-50% + ${Math.sin(th) * r}px)) scale(.3)`,
              opacity: 0,
            },
          ],
          { duration: rand(450, 800), easing: "cubic-bezier(.16,1,.3,1)" },
        );
        anim.onfinish = () => d.remove();
      } else {
        setTimeout(() => d.remove(), 500);
      }
    }
    return n;
  }

  async function burst(kind: string, at?: FxTarget, opts: FxPlayOptions = {}): Promise<number> {
    if (opts.pattern === "stream" && opts.to) {
      const spec = resolveKind(kind);
      return comet(at, opts.to, { ...opts, palette: opts.palette || spec.pal });
    }
    const ok = await begin();
    if (ok === false) {
      return 0;
    }
    if (ok === null) {
      return domBurst(kind, at, opts);
    }
    const spec = resolveKind(kind);
    const n = play(spec.layers, localPoint(targetPoint(at)), {
      ...opts,
      pal: opts.palette?.length ? opts.palette : spec.pal,
    });
    kick();
    return n;
  }

  async function hit(name = "sparkle", at?: FxTarget, opts: FxHitOptions = {}): Promise<number> {
    const def = resolveHit(name);
    const spec = resolveKind(def[0]);
    const crit = Boolean(opts.crit);
    if (opts.sound !== false) {
      if (opts.sfxName) {
        sfx(opts.sfxName, { form: opts.form, crit });
        if (crit) {
          sfx("crit", { form: opts.form });
        }
      } else {
        sfx(crit ? "crit" : "hit", { form: opts.form });
      }
    }
    if (crit) {
      shake(opts.shake ?? 1.1);
      void hitstop(opts.hitstop ?? 80);
    }
    const ok = await begin();
    if (ok === false) {
      return 0;
    }
    if (ok === null) {
      return domBurst(def[0], at, opts);
    }
    const k = crit ? 1.35 : 1;
    const ringy = crit || ["stamp", "ping", "lens", "shard"].includes(name);
    const layers: FxLayerSpec[] = [
      flashLayer(0.7 * k),
      ...(ringy ? [ringLayer(0.5 * k)] : []),
      ...spec.layers
        .filter((l) => l.e !== E.FLASH && l.e !== E.RING)
        .map((l) =>
          Object.assign({}, l, { n: Math.max(1, Math.round(l.n * (crit ? 0.9 : 0.62))) }),
        ),
      ...def[1],
    ];
    if (crit) {
      layers.push(
        streaksLayer(18, { sp: [700, 1500] }),
        ringLayer(0.95, { c: ["h"], delay: 0.06 }),
      );
    }
    const sig = sigOf(opts.form);
    if (sig && FX_SIG_PARTS[sig]) {
      layers.push(
        ...FX_SIG_PARTS[sig].map((l) => ({
          ...l,
          n: Math.max(1, Math.round(l.n * (crit ? 1 : 0.7))),
        })),
      );
    }
    const pt = targetPoint(at);
    const n = play(layers, localPoint(pt), {
      size: 1.3,
      ...opts,
      pal: opts.palette?.length ? opts.palette : spec.pal,
    });
    if (sig) {
      sigApi()?.start({
        kind: "hit",
        id: sig,
        x: pt.x,
        y: pt.y,
        crit,
        palette: opts.palette,
        dark: !onPaper(),
        time: st.time,
        layer: layer(),
      });
    }
    kick();
    return n;
  }

  async function comet(from: FxTarget, to: FxTarget, opts: FxCometOptions = {}): Promise<number> {
    const ok = await begin();
    if (!ok) {
      return 0;
    }
    const T = opts.travel || 0.55;
    const n = clamp(Math.round(opts.count ?? 12), 3, 36);
    const pal = opts.palette;
    const a = localPoint(targetPoint(from));
    play(
      [
        makeLayer(E.STREAK, n, { size: [2, 3.1], stretch: 0.05, c: ["h", 0, 2] }),
        makeLayer(E.MOTE, Math.ceil(n * 0.5), { size: [6, 10], c: ["h", 0], int: 0.9 }),
      ],
      a,
      { pattern: "stream", to, travel: T, scale: 1, ignoreDensity: true, pal },
    );
    play(
      [flashLayer(0.32), ringLayer(0.3), glintsLayer(4, { sp: [40, 160], size: [12, 24] })],
      localPoint(targetPoint(to)),
      { delay: T * 0.92, scale: 1, ignoreDensity: true, pal },
    );
    kick();
    return n;
  }

  async function sigil(at: FxTarget, opts: FxSigilOptions = {}): Promise<number> {
    const ok = await begin();
    if (!ok) {
      return 0;
    }
    const size = opts.size || 320;
    const dur = opts.duration || 1.9;
    const pal = opts.palette || ["#ffd36e", "#ff8fc0", "#fff4d6"];
    const p = localPoint(targetPoint(at));
    play(
      [
        makeLayer(E.SIGIL, 1, {
          life: [dur, dur],
          size: [size, size],
          squash: opts.flat === false ? 1 : 0.36,
          c: [0],
        }),
        makeLayer(E.PILLAR, 1, {
          life: [dur * 0.6, dur * 0.6],
          size: [size * 0.55, size * 0.55],
          delay: dur * 0.24,
          c: ["h"],
        }),
        makeLayer(E.MOTE, 26, {
          sp: [10, 60],
          life: [1, 1.8],
          size: [4, 8],
          g: -160,
          drag: 1,
          turb: [8, 2],
          c: ["h", 0, 2],
          delay: [dur * 0.2, dur * 0.5],
        }),
        glintsLayer(6, { delay: dur * 0.24, sp: [20, 120] }),
      ],
      p,
      { scale: 1, ignoreDensity: true, pal, rect: null },
    );
    kick();
    return 1;
  }

  async function impact(at: FxTarget, opts: FxImpactOptions = {}): Promise<number> {
    const ok = await begin();
    if (!ok) {
      return 0;
    }
    const k = opts.scale || 1;
    play(
      [
        flashLayer(0.9 * k),
        ringLayer(0.8 * k),
        ringLayer(0.5 * k, { c: ["h"], delay: 0.05 }),
        streaksLayer(24),
        glintsLayer(6),
        motesLayer(14),
      ],
      localPoint(targetPoint(at)),
      { ...opts, scale: k, pal: opts.palette },
    );
    kick();
    return 1;
  }

  function hitstop(ms = 70): Promise<boolean> {
    const s = settings();
    if (!s.hitstop || doc?.hidden) {
      return Promise.resolve(false);
    }
    const durMs = clamp(Number(ms) || 70, 20, 160);
    const until = performance.now() + durMs;
    st.hitUntil = Math.max(st.hitUntil, until);
    // Pause the actual desk animations, even when a later animation shorthand
    // wins over the CSS fallback. An animation already paused stays untouched.
    const desk = doc?.getElementById("pinkie-study-desk");
    for (const animation of desk?.getAnimations?.({ subtree: true }) ?? []) {
      if (animation.playState === "running" && !hitstopPaused.has(animation)) {
        try {
          animation.pause();
          hitstopPaused.add(animation);
        } catch {
          // The animation may have been removed with its element.
        }
      }
    }
    const root = doc?.documentElement;
    if (root) {
      root.dataset.pinkieHitstop = "1";
    }
    try {
      options.gsap?.globalTimeline?.pause();
    } catch {
      // Ignore if GSAP timeline is unavailable.
    }
    kick();
    return new Promise((resolve) => {
      setTimeout(() => {
        if (st.hitUntil && performance.now() >= st.hitUntil - 2) {
          endHitstop();
        }
        resolve(true);
      }, durMs);
    });
  }

  function endHitstop(): void {
    st.hitUntil = 0;
    if (doc?.documentElement) {
      delete doc.documentElement.dataset.pinkieHitstop;
    }
    for (const animation of hitstopPaused) {
      if (animation.playState === "paused") {
        try {
          animation.play();
        } catch {
          // Disconnected effects need not restart.
        }
      }
    }
    hitstopPaused.clear();
    try {
      options.gsap?.globalTimeline?.resume();
    } catch {
      // Ignore resume failures.
    }
  }

  function shake(power = 1, target?: Element | null): Animation | null {
    const s = settings();
    const amp = clamp(Number(power) || 1, 0, 3) * s.shake * 9;
    if (amp <= 0.2 || doc?.hidden) {
      return null;
    }
    const ms = 260 + 140 * Math.min(2, power);
    st.shake = { power: amp, start: performance.now(), ms, x: 0, y: 0 };
    kick();
    const node =
      (typeof Element !== "undefined" && target instanceof Element ? target : null) ??
      options.defaultShakeTarget?.() ??
      doc?.querySelector("#pinkie-study-desk .desk-content") ??
      doc?.getElementById("pinkie-study-desk") ??
      null;
    if (!node || typeof node.animate !== "function") {
      return null;
    }
    const frames: Keyframe[] = [];
    for (let i = 0; i <= 8; i += 1) {
      const k = (1 - i / 8) ** 2;
      frames.push({
        transform:
          i === 8
            ? "none"
            : `translate(${(Math.random() * 2 - 1) * amp * k}px, ${(Math.random() * 2 - 1) * amp * k}px) rotate(${(Math.random() * 2 - 1) * 0.25 * k}deg)`,
      });
    }
    return node.animate(frames, { duration: ms, easing: "linear", composite: "add" });
  }

  /* ───────────────────────── Cinematic Cut-ins ───────────────────────── */

  function keyBackground(img: HTMLImageElement): HTMLImageElement | HTMLCanvasElement {
    if (!doc) {
      return img;
    }
    try {
      const w = img.naturalWidth;
      const h = img.naturalHeight;
      if (!w || !h || w * h > 4.2e6) {
        return img;
      }
      const c = doc.createElement("canvas");
      c.width = w;
      c.height = h;
      const g = c.getContext("2d", { willReadFrequently: true });
      if (!g) {
        return img;
      }
      g.drawImage(img, 0, 0);
      const d = g.getImageData(0, 0, w, h);
      const px = d.data;
      const light = (i: number) =>
        (px[i + 3] ?? 0) > 200 &&
        Math.min(px[i] ?? 0, px[i + 1] ?? 0, px[i + 2] ?? 0) > 228 &&
        Math.max(px[i] ?? 0, px[i + 1] ?? 0, px[i + 2] ?? 0) -
          Math.min(px[i] ?? 0, px[i + 1] ?? 0, px[i + 2] ?? 0) <
          26;
      const corners = [0, (w - 1) * 4, (h - 1) * w * 4, (h * w - 1) * 4];
      if (corners.filter(light).length < 3) {
        return img;
      }
      const seen = new Uint8Array(w * h);
      const stack: number[] = [];
      for (let x = 0; x < w; x += 1) {
        stack.push(x, (h - 1) * w + x);
      }
      for (let y = 0; y < h; y += 1) {
        stack.push(y * w, y * w + w - 1);
      }
      while (stack.length) {
        const k = stack.pop();
        if (k === undefined || seen[k]) {
          continue;
        }
        seen[k] = 1;
        const i = k * 4;
        if (!light(i)) {
          continue;
        }
        px[i + 3] = 0;
        const x = k % w;
        const y = (k / w) | 0;
        if (x > 0) {
          stack.push(k - 1);
        }
        if (x < w - 1) {
          stack.push(k + 1);
        }
        if (y > 0) {
          stack.push(k - w);
        }
        if (y < h - 1) {
          stack.push(k + w);
        }
      }
      g.putImageData(d, 0, 0);
      return c;
    } catch {
      return img;
    }
  }

  function subjectBox(src: HTMLImageElement | HTMLCanvasElement): {
    focus: Vec2Tuple;
    fill: number;
    opaque: boolean;
  } {
    if (!doc) {
      return { focus: [0.5, 0.38], fill: 1, opaque: false };
    }
    try {
      const w = "naturalWidth" in src && src.naturalWidth ? src.naturalWidth : src.width;
      const h = "naturalHeight" in src && src.naturalHeight ? src.naturalHeight : src.height;
      const S = 96;
      const sh = Math.max(1, Math.round((S * h) / w));
      const c = doc.createElement("canvas");
      c.width = S;
      c.height = sh;
      const g = c.getContext("2d", { willReadFrequently: true });
      if (!g) {
        return { focus: [0.5, 0.38], fill: 1, opaque: false };
      }
      g.drawImage(src, 0, 0, S, sh);
      const d = g.getImageData(0, 0, S, sh).data;
      let x0 = S;
      let y0 = sh;
      let x1 = -1;
      let y1 = -1;
      for (let y = 0; y < sh; y += 1) {
        for (let x = 0; x < S; x += 1) {
          if ((d[(y * S + x) * 4 + 3] ?? 0) > 140) {
            x0 = Math.min(x0, x);
            x1 = Math.max(x1, x);
            y0 = Math.min(y0, y);
            y1 = Math.max(y1, y);
          }
        }
      }
      if (x1 < 0) {
        return { focus: [0.5, 0.38], fill: 1, opaque: false };
      }
      const bw = (x1 - x0 + 1) / S;
      const bh = (y1 - y0 + 1) / sh;
      if (bw > 0.97 && bh > 0.97) {
        return { focus: [0.5, 0.42], fill: 1, opaque: true };
      }
      return {
        focus: [(x0 + x1 + 1) / 2 / S, (y0 + (y1 - y0 + 1) * 0.3) / sh],
        fill: clamp(0.62 / bh, 0.7, 1.8),
        opaque: false,
      };
    } catch {
      return { focus: [0.5, 0.38], fill: 1, opaque: false };
    }
  }

  function loadTexture(url: string | null | undefined): Promise<ThreeTextureLike | null> {
    if (!url || !st.THREE) {
      return Promise.resolve(null);
    }
    const existing = textures.get(url);
    if (existing) {
      return existing;
    }
    const THREE = st.THREE;
    const p = new Promise<ThreeTextureLike | null>((resolve) => {
      const img = new Image();
      img.decoding = "async";
      img.addEventListener("load", () => {
        const src = keyBackground(img);
        const t = new THREE.Texture(src);
        t.colorSpace = THREE.NoColorSpace;
        t.premultiplyAlpha = true;
        t.generateMipmaps = true;
        t.minFilter = THREE.LinearMipmapLinearFilter;
        t.magFilter = THREE.LinearFilter;
        t.anisotropy = 4;
        t.needsUpdate = true;
        t.userData.aspect = img.naturalWidth / Math.max(1, img.naturalHeight);
        Object.assign(t.userData, subjectBox(src));
        resolve(t);
      });
      img.addEventListener("error", () => resolve(null));
      img.src = new URL(url, baseUrl).href;
    });
    textures.set(url, p);
    return p;
  }

  function sealSvg(text: string): SVGElement {
    if (!doc) {
      throw new Error("StudyGameFx requires a document");
    }
    const svg = doc.createElementNS(SVG_NS, "svg");
    svg.setAttribute("class", "pk-cut__seal");
    svg.setAttribute("viewBox", "0 0 120 120");
    svg.setAttribute("aria-hidden", "true");
    const chars = [...String(text)].slice(0, 4);
    while (chars.length < 4) {
      chars.push("");
    }
    const pos: Vec2Tuple[] = [
      [86, 46],
      [86, 98],
      [34, 46],
      [34, 98],
    ];
    svg.innerHTML =
      `<defs><filter id="pk-seal-ink" x="-6%" y="-6%" width="112%" height="112%"><feTurbulence type="fractalNoise" baseFrequency="1.4" numOctaves="2" seed="7" result="n"/>` +
      `<feColorMatrix in="n" type="matrix" values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  7 0 0 0 -1.1" result="holes"/><feComposite in="SourceGraphic" in2="holes" operator="in" result="e"/>` +
      `<feTurbulence type="fractalNoise" baseFrequency="0.05" numOctaves="2" seed="3" result="w"/><feDisplacementMap in="e" in2="w" scale="2.6" xChannelSelector="R" yChannelSelector="G"/></filter></defs>` +
      `<g filter="url(#pk-seal-ink)"><rect x="5" y="5" width="110" height="110" rx="9" fill="#c4122f"/><rect x="12.5" y="12.5" width="95" height="95" rx="5" fill="none" stroke="#fbf1e8" stroke-width="2.6"/>` +
      chars
        .map((ch, i) => {
          const p = pos[i] ?? [60, 60];
          return `<text x="${p[0]}" y="${p[1]}" text-anchor="middle" font-size="44" font-weight="900" fill="#fbf1e8" font-family="Songti SC, STSong, Noto Serif SC, serif">${ch.replace(/[<&>]/g, "")}</text>`;
        })
        .join("") +
      `</g>`;
    return svg;
  }

  function makeEl<K extends keyof HTMLElementTagNameMap>(
    tag: K,
    cls?: string,
    text?: string | null,
  ): HTMLElementTagNameMap[K] {
    if (!doc) {
      throw new Error("StudyGameFx requires a document");
    }
    const n = doc.createElement(tag);
    if (cls) {
      n.className = cls;
    }
    if (text != null) {
      n.textContent = text;
    }
    return n;
  }

  function cineText(
    preset: FxPresetId,
    opts: FxCinematicOptions,
    dur: number,
    geo: CineGeo,
    pal: string[],
  ): HTMLDivElement {
    const n = makeEl("div", "pk-cut");
    n.dataset.preset = preset;
    const formName = opts.kicker || (typeof opts.form === "object" ? opts.form?.name : "") || "";
    n.style.setProperty("--dur", `${dur}s`);
    n.style.setProperty("--theta", `${((-geo.theta * 180) / Math.PI).toFixed(2)}deg`);
    n.style.setProperty("--h0", `${(geo.h * 100).toFixed(2)}vh`);
    n.style.setProperty("--cx", `${(geo.c[0] * 100).toFixed(2)}vh`);
    n.style.setProperty("--cy", `${(-geo.c[1] * 100).toFixed(2)}vh`);
    n.style.setProperty("--accent", pal[2] || "#FFD36E");
    n.style.setProperty("--tone", pal[1] || "#DB1F74");
    const frameDiv = makeEl("div", "pk-cut__frame");
    const copy = makeEl("div", "pk-cut__copy");
    const kicker = makeEl("div", "pk-cut__kicker");
    kicker.append(makeEl("i", "", "ULTIMATE"), makeEl("b", "", ""));
    if (formName) {
      kicker.append(makeEl("span", "", formName));
    }
    copy.append(
      kicker,
      makeEl("strong", "pk-cut__title", opts.text || "碧琪 · 大招"),
      makeEl("i", "pk-cut__rule"),
      makeEl("span", "pk-cut__sub", [FX_PRESET_EN[preset], opts.sub].filter(Boolean).join("  ·  ")),
    );
    frameDiv.append(copy);
    if (preset === "stamp") {
      const iw = winRef?.innerWidth || 1280;
      const ih = winRef?.innerHeight || 720;
      const cxp = iw / 2 + geo.c[0] * ih;
      n.style.setProperty("--seal", `${((iw * 0.78 - cxp) / Math.cos(geo.theta)).toFixed(1)}px`);
      frameDiv.append(sealSvg(opts.seal || "碧琪上岸"));
    }
    n.append(frameDiv, makeEl("em", "pk-cut__skip", "点击跳过"));
    layer().append(n);
    return n;
  }

  function domCinematic(preset: FxPresetId, opts: FxCinematicOptions): Promise<FxCinematicResult> {
    return new Promise((resolve) => {
      let finished = false;
      const pal = opts.palette && opts.palette.length >= 3 ? opts.palette : DEFAULT_PALETTE;
      const n = cineText(preset, opts, 1, FX_PRESET_GEO[preset], pal);
      n.classList.add("is-flat");
      const end = (skipped = false) => {
        if (finished) {
          return;
        }
        finished = true;
        clearTimeout(timer);
        n.remove();
        resolve({ played: true, flat: true, skipped, preset });
      };
      n.addEventListener("pointerdown", () => end(true));
      const timer = setTimeout(() => end(false), 1000);
    });
  }

  async function ensureComposer(): Promise<boolean> {
    if (st.composer) {
      return true;
    }
    const addons = await loadAddons();
    if (!addons || !st.renderer || !st.THREE || !st.scene) {
      return false;
    }
    const { EffectComposer, RenderPass, UnrealBloomPass, OutputPass } = addons;
    const composer = new EffectComposer(st.renderer);
    composer.setPixelRatio?.(st.dpr);
    composer.setSize(st.w, st.h);
    st.renderPass = new RenderPass(st.scene, st.camera);
    st.renderPass.clear = true;
    st.bloomPass = new UnrealBloomPass(new st.THREE.Vector2(st.w, st.h), 0.42, 0.35, 0.9);
    st.outputPass = new OutputPass();
    composer.addPass(st.renderPass);
    composer.addPass(st.bloomPass);
    composer.addPass(st.outputPass);
    st.composer = composer;
    return true;
  }

  async function warm(): Promise<void> {
    try {
      if (!st.renderer || st.warmed || !st.cineQuad || !st.cineMat || !st.scene) {
        return;
      }
      st.warmed = true;
      st.cineQuad.visible = true;
      st.renderer.compile(st.scene, st.camera);
      st.cineQuad.visible = Boolean(st.cine);
      if (settings().bloom >= 0.6 && (await ensureComposer()) && st.composer) {
        const v = st.cineQuad.visible;
        st.cineQuad.visible = true;
        if (st.cineMat.uniforms.uFade) {
          st.cineMat.uniforms.uFade.value = 0;
        }
        st.composer.render();
        if (st.cineMat.uniforms.uFade) {
          st.cineMat.uniforms.uFade.value = 1;
        }
        st.cineQuad.visible = v;
        st.renderer.setRenderTarget(null);
        st.renderer.clear();
      }
    } catch {
      // Warmup failures do not block normal playback.
    }
  }

  function stepCine(dt: number, frozen: boolean): void {
    const c = st.cine;
    if (!c || !st.cineMat) {
      return;
    }
    if (!frozen) {
      c.t += dt;
    }
    const T = clamp(c.t / c.dur, 0, 1);
    const u = st.cineMat.uniforms;
    if (u.uT) {
      u.uT.value = T;
    }
    if (u.uTime) {
      u.uTime.value = st.time;
    }
    for (const sys of Object.values(st.meshes)) {
      if (sys?.mesh.material.uniforms.uGlow) {
        sys.mesh.material.uniforms.uGlow.value = (0.35 + settings().bloom * 0.65) * 0.75;
      }
    }
    const fire = (name: string, atFrac: number, fn: () => void) => {
      if (T >= atFrac && !c.fired.has(name)) {
        c.fired.add(name);
        try {
          fn();
        } catch {
          // Single burst cue failure must not break the cinematic timeline.
        }
      }
    };
    const W = st.w;
    const H = st.h;
    const g = c.geo;
    const P = c.preset;
    const pal = c.pal;
    const one: FxPlayOptions = { scale: 1, ignoreDensity: true, pal };
    const cx = W / 2 + g.c[0] * H;
    const cy = H / 2 - g.c[1] * H;
    const dir: Vec2Tuple = [Math.cos(g.theta), -Math.sin(g.theta)];
    const perp: Vec2Tuple = [Math.sin(g.theta), Math.cos(g.theta)];
    const at = (along: number, across = 0): Point2D => ({
      x: cx + dir[0] * along * H + perp[0] * across * H,
      y: cy + dir[1] * along * H + perp[1] * across * H,
    });
    const density = Math.max(0.35, settings().density);

    if (!["ink", "warp", "curtain"].includes(P)) {
      fire("enter", 0.07, () => {
        for (let i = -2; i <= 2; i += 1) {
          play(
            [
              streaksLayer(Math.round(9 * density), {
                sp: [1200, 2200],
                g: 0,
                drag: 0.9,
                stretch: 0.07,
                life: [0.35, 0.6],
                c: ["h", 2],
              }),
            ],
            at((W / H) * 0.55, i * g.h * 0.38),
            { ...one, pattern: "spray", angle: Math.atan2(-dir[1], -dir[0]), spread: 0.025 },
          );
        }
      });
    }
    fire("focus", 0.32, () => {
      for (let i = 0; i < 6; i += 1) {
        play(
          [glintsLayer(1, { size: [22, 44], sp: [0, 30], c: ["h", 2] })],
          at(rand(-0.6, 0.9) * (W / H) * 0.5, (i % 2 ? 1 : -1) * g.h),
          one,
        );
      }
    });
    if (P === "burst") {
      fire("nova", 0.08, () => {
        play([flashLayer(2.4), ringLayer(1.8, { c: [2] })], at((-W / H) * 0.17), one);
      });
    }
    if (P === "slash") {
      fire("cut", 0.06, () => {
        play(
          [streaksLayer(Math.round(34 * density), { sp: [500, 1400], g: 120, c: ["h", 2] })],
          at(0),
          { ...one, pattern: "spray", angle: Math.atan2(dir[1], dir[0]) + Math.PI, spread: 0.12 },
        );
        play(
          [streaksLayer(Math.round(34 * density), { sp: [500, 1400], g: 120, c: ["h", 2] })],
          at(0),
          { ...one, pattern: "spray", angle: Math.atan2(dir[1], dir[0]), spread: 0.12 },
        );
      });
      fire("cut-shake", 0.11, () => {
        shake(1.1);
      });
    }
    if (P === "spell") {
      fire("pillar", 0.3, () => {
        const base = { x: W / 2 - 0.36 * H, y: H / 2 + 0.3 * H };
        play(
          [
            makeLayer(E.MOTE, Math.round(40 * density), {
              sp: [10, 60],
              life: [1.2, 2],
              size: [4, 9],
              g: -150,
              drag: 0.8,
              turb: [10, 2],
              c: ["h", 2, 0],
            }),
          ],
          base,
          {
            ...one,
            rect: { left: W / 2 - H * 0.5, top: base.y - H * 0.06, width: H, height: H * 0.12 },
          },
        );
      });
    }
    if (P === "curtain") {
      fire("dust", 0.08, () => {
        play(
          [
            makeLayer(E.MOTE, Math.round(46 * density), {
              sp: [4, 30],
              life: [1.6, 2.4],
              size: [3, 7],
              g: -8,
              drag: 0.5,
              turb: [12, 0.8],
              c: ["w", 2],
              int: 0.7,
            }),
          ],
          { x: W / 2, y: H / 2 },
          { ...one, rect: { left: W / 2 - H * 0.32, top: 0, width: H * 0.64, height: H } },
        );
      });
      fire("foil", 0.3, () => {
        play(
          [
            makeLayer(E.FOIL, Math.round(60 * density), {
              sp: [80, 200],
              life: [1.8, 2.6],
              size: [6, 10],
              aspect: 0.6,
              g: 160,
              drag: 1.2,
              turb: [26, 2],
              spin: [-4, 4],
              tumble: [5, 11],
              c: [2, 0, "w"],
            }),
          ],
          { x: W / 2, y: 0 },
          { ...one, pattern: "rain", window: c.dur * 0.4 },
        );
      });
    }
    if (P === "warp") {
      fire("converge", 0.04, () => {
        play(
          [
            streaksLayer(Math.round(70 * density), {
              sp: [900, 1600],
              g: 0,
              drag: 0,
              stretch: 0.06,
              life: [0.32, 0.42],
              c: ["h", 2],
            }),
          ],
          at(0),
          { ...one, pattern: "ring", power: -1, radius: H * 0.75 },
        );
      });
    }
    if (P === "rain") {
      fire("fall", 0.05, () => {
        play(
          [
            streaksLayer(Math.round(80 * density), {
              sp: [700, 1100],
              g: 400,
              drag: 0.2,
              stretch: 0.05,
              size: [1.6, 2.6],
              life: [1, 1.4],
              c: ["h", 2, 0],
            }),
          ],
          { x: W / 2, y: 0 },
          { ...one, pattern: "rain", window: c.dur * 0.62, wind: 260 },
        );
      });
    }
    if (P === "stamp") {
      fire("seal", 0.26, () => {
        const p = sealPointForGeo(c.geo, W, H);
        shake(1.6);
        void hitstop(70);
        sfx("stamp");
        play(
          [
            ringLayer(1.1, { c: [0] }),
            makeLayer(E.PUFF, Math.round(8 * density), {
              sp: [80, 260],
              life: [0.8, 1.4],
              size: [50, 110],
              drag: 3,
              grow: 1.2,
              c: ["#e8ddd3", "#cbbcb0"],
              int: 0.7,
            }),
            makeLayer(E.INK, Math.round(14 * density), {
              sp: [200, 600],
              life: [0.4, 0.8],
              size: [4, 9],
              g: 500,
              drag: 2.4,
              c: [1],
            }),
          ],
          p,
          one,
        );
      });
    }
    if (P === "beam") {
      fire("flare", 0.1, () => {
        play(
          [flashLayer(2.4, { c: ["h"] }), glintsLayer(4, { size: [40, 70], sp: [0, 40] })],
          at((W / H) * 0.2),
          one,
        );
      });
    }
    if (P === "ink") {
      fire("blot", 0.05, () => {
        for (let i = 0; i < 10; i += 1) {
          const a = (i / 10) * Math.PI * 2 + rand(-0.2, 0.2);
          const ex = cx + Math.cos(a) * H * 0.6 * rand(0.95, 1.12);
          const ey = cy + Math.sin(a) * H * 0.36 * rand(0.95, 1.12);
          if (i % 2) {
            play(
              [
                makeLayer(E.INK, 1, {
                  sp: [10, 40],
                  life: [1.6, 2.1],
                  size: [H * 0.035, H * 0.07],
                  drag: 4,
                  delay: [0.08, 0.22],
                  int: 0.8,
                  c: ["#1c1218"],
                }),
              ],
              { x: ex, y: ey },
              one,
            );
          }
          play(
            [
              makeLayer(E.INK, Math.round(4 * density), {
                sp: [260, 700],
                life: [0.4, 0.8],
                size: [3, 8],
                g: 600,
                drag: 2.4,
                delay: [0.1, 0.2],
                c: ["#1c1218"],
              }),
            ],
            { x: ex, y: ey },
            {
              ...one,
              pattern: "spray",
              angle: Math.atan2(Math.sin(a) * 0.6, Math.cos(a)),
              spread: 0.5,
            },
          );
        }
      });
    }
    fire("release", 0.84, () => {
      const p = P === "warp" ? at(0) : at((-W / H) * 0.1);
      if (P === "ink") {
        play(
          [
            makeLayer(E.INK, Math.round(36 * density), {
              sp: [300, 1100],
              life: [0.5, 1],
              size: [4, 12],
              g: 700,
              drag: 2.2,
              c: ["#1c1218"],
            }),
            ringLayer(1.6, { c: [1] }),
          ],
          p,
          one,
        );
      } else {
        play(
          [
            flashLayer(2.2),
            ringLayer(2.4),
            ringLayer(1.5, { c: ["h"], delay: 0.06 }),
            streaksLayer(Math.round(70 * density), { sp: [600, 1700] }),
            glintsLayer(14, { size: [20, 48] }),
            motesLayer(Math.round(44 * density), { life: [1.4, 2.4], sp: [60, 420] }),
          ],
          p,
          one,
        );
      }
      const kind = resolveKind(c.particle);
      play(
        kind.layers.filter((l) => l.e !== E.FLASH && l.e !== E.RING),
        p,
        { ...one, scale: 1.1 * density, pal },
      );
      const sig = sigOf(c.opts.form);
      if (sig && FX_SIG_PARTS[sig]) {
        play(FX_SIG_PARTS[sig], p, { ...one, scale: 1.4 * density, pal });
      }
      shake(0.7);
      sfx("release", { form: c.opts.form });
    });
    if (c.t >= c.dur) {
      c.done(false);
    }
  }

  async function runCinematic(
    presetArg: string,
    opts: FxCinematicOptions,
  ): Promise<FxCinematicResult> {
    const s = settings();
    const preset: FxPresetId = FX_PRESETS.includes(presetArg as FxPresetId)
      ? (presetArg as FxPresetId)
      : "burst";
    if (doc?.hidden || s.cine === "off") {
      return { played: false, reason: s.cine === "off" ? "off" : "hidden" };
    }
    if (!(await ensure()) || !st.THREE || !st.cineMat || !st.cineQuad || !st.canvas) {
      return domCinematic(preset, opts);
    }
    const THREE = st.THREE;
    const geo = FX_PRESET_GEO[preset];
    const pal = opts.palette && opts.palette.length >= 3 ? opts.palette : DEFAULT_PALETTE;
    const formId = typeof opts.form === "string" ? opts.form : opts.form?.id;
    const artUrl = opts.art || (formId ? DEFAULT_ART[formId] : undefined) || DEFAULT_ART.daily;
    const tex = await Promise.race([
      loadTexture(artUrl),
      new Promise<null>((resolve) => {
        setTimeout(() => resolve(null), 900);
      }),
    ]);
    const dur = (opts.duration || FX_PRESET_TIMING[preset]) * (s.cine === "short" ? 0.62 : 1);
    const u = st.cineMat.uniforms;
    const col = (c: string) => new THREE.Color(c).convertLinearToSRGB();
    if (u.uPreset) {
      u.uPreset.value = FX_PRESETS.indexOf(preset);
    }
    if (u.uDur) {
      u.uDur.value = dur;
    }
    (u.uC0?.value as { copy: (v: unknown) => void } | undefined)?.copy(
      col(pal[0] ?? DEFAULT_PALETTE[0]!),
    );
    (u.uC1?.value as { copy: (v: unknown) => void } | undefined)?.copy(
      col(pal[1] ?? DEFAULT_PALETTE[1]!),
    );
    (u.uC2?.value as { copy: (v: unknown) => void } | undefined)?.copy(
      col(pal[2] ?? DEFAULT_PALETTE[2]!),
    );
    if (u.uArt) {
      u.uArt.value = tex;
    }
    if (u.uArtOk) {
      u.uArtOk.value = tex ? 1 : 0;
    }
    if (u.uArtAspect) {
      u.uArtAspect.value = tex?.userData.aspect || 1;
    }
    const focus = opts.focus || tex?.userData.focus || ([0.5, 0.38] as Vec2Tuple);
    (u.uFocus?.value as ThreeVector2Like | undefined)?.set(focus[0], focus[1]);
    if (u.uArtScale) {
      u.uArtScale.value = opts.artScale || tex?.userData.fill || 1;
    }
    if (u.uDof) {
      u.uDof.value = s.dof ? 1 : 0;
    }
    if (u.uT) {
      u.uT.value = 0;
    }
    if (u.uFade) {
      u.uFade.value = 1;
    }
    if (u.uTheta) {
      u.uTheta.value = geo.theta;
    }
    if (u.uH0) {
      u.uH0.value = geo.h;
    }
    (u.uBc?.value as ThreeVector2Like | undefined)?.set(geo.c[0], geo.c[1]);
    if (s.bloom >= 0.6) {
      await ensureComposer();
    }
    const prevHost = st.active;
    if (prevHost) {
      detachScene(true);
    }
    layer().append(st.canvas);
    st.canvas.dataset.live = "1";
    st.canvas.dataset.cine = "1";
    resize();
    st.cineQuad.visible = true;
    const text = cineText(preset, opts, dur, geo, pal);
    return new Promise((resolve) => {
      const done = (skipped = false) => {
        if (!st.cine) {
          return;
        }
        st.cine = null;
        if (st.cineQuad) {
          st.cineQuad.visible = false;
        }
        if (skipped) {
          sigApi()?.stopUlt();
        }
        applySettings();
        if (st.canvas) {
          delete st.canvas.dataset.cine;
        }
        text.remove();
        winRef?.removeEventListener("keydown", onKey, true);
        text.removeEventListener("pointerdown", onSkip);
        if (prevHost) {
          attachScene(prevHost);
        } else {
          draw();
          kick();
        }
        resolve({ played: true, skipped, preset });
      };
      const onSkip = () => done(true);
      const onKey = (event: KeyboardEvent) => {
        if (event.key === "Escape" || event.key === " " || event.key === "Enter") {
          event.preventDefault();
          event.stopPropagation();
          done(true);
        }
      };
      text.addEventListener("pointerdown", onSkip);
      winRef?.addEventListener("keydown", onKey, true);
      st.cine = {
        preset,
        t: 0,
        dur,
        opts,
        geo,
        pal,
        particle: opts.particle || "sparkle",
        fired: new Set(),
        done,
      };
      const sig = sigOf(opts.form);
      if (sig) {
        sigApi()?.start({
          kind: "ult",
          id: sig,
          palette: pal,
          dark: preset !== "ink",
          time: st.time,
          layer: layer(),
          cineGeo: geo,
        });
      }
      kick();
      sfx("ult", { form: opts.form, preset, dur });
    });
  }

  function cinematic(preset: string, opts: FxCinematicOptions = {}): Promise<FxCinematicResult> {
    const job = st.cineQueue.then(() => runCinematic(preset, opts));
    st.cineQueue = job.catch(() => undefined);
    return job;
  }

  /* ───────────────────────── 3D Scene Host ───────────────────────── */

  function registerScene(name: string, factory: FxSceneFactory): void {
    sceneFactories.set(name, factory);
  }

  function detachScene(temp: boolean): void {
    if (!st.active) {
      return;
    }
    if (!temp) {
      try {
        st.active.instance?.dispose?.();
      } catch {
        // Scene disposal errors do not break engine cleanup.
      }
    }
    st.active = temp ? st.active : null;
  }

  function attachScene(handle: FxSceneHandle): void {
    st.active = handle;
    if (st.canvas) {
      handle.host.append(st.canvas);
      st.canvas.dataset.live = "1";
    }
    resize();
    kick();
  }

  function closeScene(): void {
    if (!st.active) {
      return;
    }
    detachScene(false);
    if (st.canvas) {
      layer().append(st.canvas);
    }
    resize();
    draw();
    hideCanvasIfIdle();
  }

  async function scene(
    name: string,
    opts: Record<string, unknown> & { host?: HTMLElement } = {},
  ): Promise<FxSceneHandle | null> {
    const factory = sceneFactories.get(name);
    if (!factory) {
      throw new Error(`没有这个场景：${name}`);
    }
    if (!(await ensure()) || !st.THREE) {
      return null;
    }
    const addons = await loadAddons();
    if (st.active) {
      closeScene();
    }
    const handle: FxSceneHandle = {
      name,
      host: opts.host || layer(),
      instance: null,
      close: () => {
        if (st.active === handle) {
          closeScene();
        }
      },
      invalidate: () => {
        draw();
        kick();
      },
    };
    handle.instance = await factory({
      THREE: st.THREE,
      addons,
      engine: api,
      host: handle.host,
      opts,
      settings: settings(),
    });
    if (handle.instance?.opaque && settings().bloom >= 0.6) {
      await ensureComposer();
    }
    attachScene(handle);
    return handle;
  }

  /* ───────────────────────── WebAudio Synthesizer ───────────────────────── */

  function soundOn(): boolean {
    try {
      const raw = JSON.parse(storage?.getItem(SOUND_STORAGE_KEY) || "null") as {
        on?: boolean;
      } | null;
      if (raw && raw.on === false) {
        return false;
      }
    } catch {
      // Default to sound enabled.
    }
    return true;
  }

  let audioIdleTimer: ReturnType<typeof setTimeout> | null = null;
  function scheduleAudioSuspend(ctx: AudioContext): void {
    if (audioIdleTimer) {
      clearTimeout(audioIdleTimer);
    }
    audioIdleTimer = setTimeout(() => {
      audioIdleTimer = null;
      if (audio.ctx === ctx && ctx.state === "running" && typeof ctx.suspend === "function") {
        void ctx.suspend().catch(() => {});
      }
    }, 3000);
  }

  function ensureAudio(): AudioContext | null {
    if (audio.ctx) {
      if (audio.ctx.state === "suspended" && typeof audio.ctx.resume === "function") {
        void audio.ctx.resume().catch(() => {});
      }
      scheduleAudioSuspend(audio.ctx);
      return audio.ctx;
    }
    const AC = getWebAudioCtor(winRef);
    if (!AC) {
      return null;
    }
    const ctx = new AC();
    audio.ctx = ctx;
    audio.master = ctx.createGain();
    audio.master.connect(ctx.destination);
    const conv = ctx.createConvolver();
    const len = Math.floor(ctx.sampleRate * 1.6);
    const buf = ctx.createBuffer(2, len, ctx.sampleRate);
    for (let ch = 0; ch < 2; ch += 1) {
      const d = buf.getChannelData(ch);
      for (let i = 0; i < len; i += 1) {
        d[i] = (Math.random() * 2 - 1) * (1 - i / len) ** 2.6;
      }
    }
    conv.buffer = buf;
    audio.wet = ctx.createGain();
    audio.wet.gain.value = 0.28;
    audio.wet.connect(conv);
    conv.connect(audio.master);
    scheduleAudioSuspend(ctx);
    return ctx;
  }

  function voice(ctx: AudioContext, params: VoiceParams): void {
    if (!audio.master || !audio.wet) {
      return;
    }
    const type = params.type ?? "sine";
    const freq = params.freq ?? 440;
    const at = params.at ?? 0;
    const dur = params.dur ?? 0.3;
    const level = params.level ?? 0.3;
    const partials = params.partials ?? [1];
    const wet = params.wet ?? 0.3;
    const attack = params.attack ?? 0.005;
    const t0 = ctx.currentTime + at;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.linearRampToValueAtTime(level, t0 + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    g.connect(audio.master);
    if (wet) {
      const w = ctx.createGain();
      w.gain.value = wet;
      g.connect(w);
      w.connect(audio.wet);
    }
    partials.forEach((ratio, i) => {
      const o = ctx.createOscillator();
      const og = ctx.createGain();
      o.type = type;
      o.frequency.setValueAtTime(freq * ratio, t0);
      if (params.to) {
        o.frequency.exponentialRampToValueAtTime(params.to * ratio, t0 + dur);
      }
      og.gain.value = 1 / (1 + i * 1.6);
      o.connect(og);
      og.connect(g);
      o.start(t0);
      o.stop(t0 + dur + 0.05);
    });
  }

  function noiseHit(ctx: AudioContext, params: NoiseParams): void {
    if (!audio.master || !audio.wet) {
      return;
    }
    const at = params.at ?? 0;
    const dur = params.dur ?? 0.12;
    const level = params.level ?? 0.25;
    const freq = params.freq ?? 1800;
    const q = params.q ?? 0.8;
    const type = params.type ?? "bandpass";
    const wet = params.wet ?? 0.2;
    const t0 = ctx.currentTime + at;
    const len = Math.max(1, Math.floor(ctx.sampleRate * dur));
    const b = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = b.getChannelData(0);
    for (let i = 0; i < len; i += 1) {
      d[i] = (Math.random() * 2 - 1) * (1 - i / len);
    }
    const src = ctx.createBufferSource();
    const f = ctx.createBiquadFilter();
    const g = ctx.createGain();
    src.buffer = b;
    f.type = type;
    f.frequency.value = freq;
    f.Q.value = q;
    g.gain.value = level;
    src.connect(f);
    f.connect(g);
    g.connect(audio.master);
    if (wet) {
      const w = ctx.createGain();
      w.gain.value = wet;
      g.connect(w);
      w.connect(audio.wet);
    }
    src.start(t0);
  }

  function sweep(ctx: AudioContext, params: SweepParams): void {
    if (!audio.master || !audio.wet) {
      return;
    }
    const at = params.at ?? 0;
    const dur = params.dur ?? 0.6;
    const from = params.from ?? 300;
    const to = params.to ?? 4000;
    const level = params.level ?? 0.15;
    const q = params.q ?? 0.7;
    const type = params.type ?? "bandpass";
    const wet = params.wet ?? 0.3;
    const rise = params.rise ?? true;
    const t0 = ctx.currentTime + at;
    const len = Math.max(1, Math.floor(ctx.sampleRate * dur));
    const b = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = b.getChannelData(0);
    for (let i = 0; i < len; i += 1) {
      const k = i / len;
      d[i] = (Math.random() * 2 - 1) * (rise ? k * k * (1 - k * k * k * 0.6) : (1 - k) ** 2);
    }
    const src = ctx.createBufferSource();
    const f = ctx.createBiquadFilter();
    const g = ctx.createGain();
    src.buffer = b;
    f.type = type;
    f.Q.value = q;
    f.frequency.setValueAtTime(from, t0);
    f.frequency.exponentialRampToValueAtTime(to, t0 + dur);
    g.gain.value = level;
    src.connect(f);
    f.connect(g);
    g.connect(audio.master);
    if (wet) {
      const w = ctx.createGain();
      w.gain.value = wet;
      g.connect(w);
      w.connect(audio.wet);
    }
    src.start(t0);
  }

  function formTimbre(form: string | FxFormMeta | null | undefined): string {
    if (!form) {
      return "bell";
    }
    if (typeof form === "string") {
      return formTimbreMap[form] || "bell";
    }
    return (form.id ? formTimbreMap[form.id] : undefined) || form.sound || "bell";
  }

  function setFormTimbre(map: Record<string, string>): void {
    Object.assign(formTimbreMap, map || {});
  }

  function sfx(name: string, opts: FxSfxOptions = {}): boolean {
    if (!audio.gesture || doc?.hidden || !soundOn() || (doc?.hasFocus && !doc.hasFocus())) {
      return false;
    }
    const ctx = ensureAudio();
    if (!ctx || !audio.master) {
      return false;
    }
    if (ctx.state === "suspended") {
      void ctx.resume().catch(() => undefined);
    }
    audio.master.gain.value = settings().volume * 0.42;
    const timbreKey = opts.timbre || formTimbre(opts.form);
    const [type, partials, ring] = FX_TIMBRES[timbreKey] ?? FX_TIMBRES.bell!;
    const base = 523.25 * (opts.pitch || 1);

    switch (name) {
      case "hit":
        noiseHit(ctx, { dur: 0.035, level: 0.16, freq: 4200, q: 0.9, type: "highpass", wet: 0.05 });
        voice(ctx, {
          type: "sine",
          freq: base * 1.5,
          to: base * 1.05,
          dur: 0.14,
          level: 0.12,
          wet: 0.1,
        });
        voice(ctx, {
          type,
          partials,
          freq: base * 2,
          dur: 0.25 + ring * 0.15,
          level: 0.06,
          wet: 0.3,
        });
        break;
      case "crit":
        voice(ctx, { type: "sine", freq: 72, to: 36, dur: 0.42, level: 0.42, wet: 0 });
        noiseHit(ctx, { dur: 0.16, level: 0.24, freq: 1100, q: 0.6 });
        voice(ctx, {
          type: "sine",
          partials: [1, 2.76, 5.4],
          freq: base * 3,
          dur: 0.7,
          level: 0.05,
          wet: 0.6,
        });
        voice(ctx, {
          type,
          partials,
          freq: base * 1.5,
          dur: 0.5 + ring * 0.3,
          level: 0.08,
          wet: 0.4,
        });
        break;
      case "combo":
        [0, 1, 2].forEach((i) => {
          const mult = [1, 1.25, 1.5][i] ?? 1;
          voice(ctx, {
            type: "sine",
            partials: [1, 2.76],
            freq: base * mult * (1 + (opts.n || 0) * 0.01),
            at: i * 0.045,
            dur: 0.3,
            level: 0.07,
            wet: 0.4,
          });
        });
        break;
      case "ult": {
        const d = opts.dur || 1.8;
        sweep(ctx, { dur: d * 0.7, from: 220, to: 5200, level: 0.11, q: 0.6, wet: 0.35 });
        voice(ctx, {
          type: "sine",
          freq: 55,
          to: 82,
          dur: d * 0.78,
          level: 0.1,
          wet: 0,
          attack: 0.3,
        });
        [1, 1.26, 1.5, 1.89].forEach((r, i) => {
          voice(ctx, {
            type,
            partials,
            freq: base * r * 0.5,
            at: 0.12 + i * 0.03,
            dur: 1.4 + ring * 0.4,
            level: 0.05,
            wet: 0.55,
            attack: 0.02,
          });
        });
        break;
      }
      case "release":
        voice(ctx, { type: "sine", freq: 64, to: 30, dur: 0.7, level: 0.48, wet: 0.05 });
        sweep(ctx, {
          dur: 0.55,
          from: 1800,
          to: 240,
          level: 0.2,
          type: "lowpass",
          rise: false,
          wet: 0.5,
        });
        for (let i = 0; i < 6; i += 1) {
          voice(ctx, {
            type: "sine",
            partials: [1, 2.01],
            freq: 1800 + Math.random() * 2400,
            at: 0.05 + i * 0.06,
            dur: 0.5,
            level: 0.025,
            wet: 0.75,
          });
        }
        break;
      case "coin":
        voice(ctx, {
          type: "sine",
          partials: [1, 2.01],
          freq: 2637,
          dur: 0.18,
          level: 0.055,
          wet: 0.35,
        });
        voice(ctx, { type: "sine", freq: 3951, at: 0.045, dur: 0.32, level: 0.04, wet: 0.5 });
        noiseHit(ctx, { dur: 0.02, level: 0.045, freq: 6000, type: "highpass", wet: 0.1 });
        break;
      case "sparkle":
        [1, 1.25, 1.5, 2, 2.5].forEach((r, i) => {
          voice(ctx, {
            type: "sine",
            partials: [1, 3],
            freq: 1318.5 * r,
            at: i * 0.04,
            dur: 0.5,
            level: 0.033,
            wet: 0.7,
            attack: 0.01,
          });
        });
        break;
      case "stamp":
        voice(ctx, { type: "sine", freq: 130, to: 52, dur: 0.26, level: 0.5, wet: 0.1 });
        noiseHit(ctx, { dur: 0.12, level: 0.3, freq: 700, type: "lowpass", wet: 0.15 });
        noiseHit(ctx, { dur: 0.05, level: 0.08, freq: 2400, q: 0.5, wet: 0.1 });
        break;
      case "whoosh":
        sweep(ctx, { dur: 0.28, from: 500, to: 2600, level: 0.13, q: 0.5, wet: 0.3 });
        sweep(ctx, {
          at: 0.26,
          dur: 0.24,
          from: 2600,
          to: 900,
          level: 0.1,
          q: 0.5,
          rise: false,
          wet: 0.3,
        });
        break;
      case "gacha-turn":
        [0, 1, 2, 3, 4, 5].forEach((i) => {
          noiseHit(ctx, { at: i * 0.07, dur: 0.03, level: 0.16, freq: 2600, q: 4, wet: 0.05 });
        });
        break;
      case "capsule-drop":
        voice(ctx, { type: "sine", freq: 300, to: 120, dur: 0.18, level: 0.25, wet: 0.2 });
        voice(ctx, {
          type: "sine",
          freq: 260,
          to: 110,
          at: 0.22,
          dur: 0.12,
          level: 0.12,
          wet: 0.2,
        });
        break;
      case "open": {
        const lv = opts.rarity === "SSR" ? 3 : opts.rarity === "SR" ? 2 : 1;
        if (lv >= 2) {
          sweep(ctx, { dur: 0.5, from: 400, to: 4800, level: 0.08, wet: 0.4 });
        }
        const ratios = [1, 1.25, 1.5, 2, 2.5, 3, 4, 5];
        for (let i = 0; i < 2 + lv * 2; i += 1) {
          voice(ctx, {
            type,
            partials,
            freq: base * (ratios[i] ?? 1),
            at: 0.05 + i * 0.06,
            dur: 0.6 + lv * 0.3,
            level: 0.06 + lv * 0.015,
            wet: 0.5,
          });
        }
        break;
      }
      case "levelup":
        voice(ctx, { type: "sine", freq: base * 0.5, dur: 1, level: 0.07, wet: 0.4 });
        [1, 1.25, 1.5, 2].forEach((r, i) => {
          voice(ctx, {
            type: "sine",
            partials: [1, 2.76, 5.4],
            freq: base * r,
            at: i * 0.07,
            dur: 0.9,
            level: 0.07,
            wet: 0.55,
          });
        });
        break;
      case "boss-hit":
        voice(ctx, { type: "sine", freq: 75, to: 35, dur: 0.5, level: 0.5, wet: 0.2 });
        noiseHit(ctx, { dur: 0.3, level: 0.35, freq: 400, q: 0.4, type: "lowpass" });
        break;
      case "miss":
        voice(ctx, { type: "sine", freq: 392, to: 330, dur: 0.22, level: 0.07, wet: 0.2 });
        break;
      case "hit-ink":
        sweep(ctx, {
          dur: 0.11,
          from: 6200,
          to: 1400,
          level: 0.16,
          q: 2.2,
          rise: false,
          wet: 0.05,
        });
        noiseHit(ctx, {
          at: 0.07,
          dur: 0.05,
          level: 0.12,
          freq: 900,
          q: 0.7,
          type: "lowpass",
          wet: 0.05,
        });
        voice(ctx, {
          type: "triangle",
          freq: 311,
          to: 233,
          at: 0.06,
          dur: 0.12,
          level: 0.1,
          wet: 0.1,
        });
        break;
      case "hit-star":
        [1, 1.5, 2, 3].forEach((r, i) => {
          voice(ctx, {
            type: "sine",
            partials: [1, 2.76, 5.4],
            freq: 1046 * r,
            at: i * 0.028,
            dur: 0.5,
            level: 0.05,
            wet: 0.6,
          });
        });
        noiseHit(ctx, { dur: 0.02, level: 0.08, freq: 7000, type: "highpass", wet: 0.2 });
        break;
      case "hit-bubble":
        voice(ctx, {
          type: "sine",
          freq: 280,
          to: 880,
          dur: 0.07,
          level: 0.2,
          wet: 0.1,
          attack: 0.002,
        });
        voice(ctx, {
          type: "sine",
          freq: 620,
          to: 1500,
          at: 0.075,
          dur: 0.05,
          level: 0.1,
          wet: 0.25,
          attack: 0.002,
        });
        noiseHit(ctx, { at: 0.07, dur: 0.012, level: 0.1, freq: 3000, type: "highpass", wet: 0 });
        break;
      case "hit-petal":
        sweep(ctx, { dur: 0.22, from: 800, to: 3200, level: 0.07, q: 0.5, wet: 0.4 });
        voice(ctx, {
          type: "sine",
          partials: [1, 4],
          freq: 784,
          at: 0.05,
          dur: 0.5,
          level: 0.06,
          wet: 0.6,
        });
        voice(ctx, {
          type: "sine",
          partials: [1, 4],
          freq: 1175,
          at: 0.12,
          dur: 0.5,
          level: 0.04,
          wet: 0.6,
        });
        break;
      case "hit-neon":
        voice(ctx, {
          type: "sawtooth",
          partials: [1, 1.005],
          freq: 1760,
          to: 220,
          dur: 0.13,
          level: 0.09,
          wet: 0.15,
        });
        voice(ctx, { type: "square", freq: 110, to: 55, dur: 0.1, level: 0.07, wet: 0 });
        noiseHit(ctx, { dur: 0.03, level: 0.12, freq: 5200, q: 4, wet: 0.1 });
        break;
      case "hit-stamp":
        voice(ctx, { type: "sine", freq: 130, to: 52, dur: 0.22, level: 0.42, wet: 0 });
        noiseHit(ctx, { dur: 0.05, level: 0.26, freq: 600, q: 0.5, type: "lowpass", wet: 0.05 });
        noiseHit(ctx, { at: 0.012, dur: 0.02, level: 0.14, freq: 3200, type: "highpass", wet: 0 });
        voice(ctx, { type: "triangle", freq: 392, at: 0.05, dur: 0.16, level: 0.05, wet: 0.3 });
        break;
      case "firework":
        sweep(ctx, { dur: 0.28, from: 500, to: 2600, level: 0.06, q: 3, wet: 0.2 });
        noiseHit(ctx, { at: 0.28, dur: 0.3, level: 0.2, freq: 1800, q: 0.4, wet: 0.5 });
        voice(ctx, { type: "sine", freq: 90, to: 45, at: 0.28, dur: 0.3, level: 0.25, wet: 0.2 });
        [1, 1.5, 2].forEach((r, i) => {
          voice(ctx, {
            type: "sine",
            partials: [1, 2.76],
            freq: base * 2 * r * (opts.pitch2 || 1),
            at: 0.3 + i * 0.04,
            dur: 0.7,
            level: 0.035,
            wet: 0.7,
          });
        });
        break;
      case "ribbon":
        sweep(ctx, { dur: 0.35, from: 3000, to: 700, level: 0.09, q: 0.6, rise: false, wet: 0.3 });
        [1, 1.25, 1.5, 2].forEach((r, i) => {
          voice(ctx, {
            type: "triangle",
            partials: [1, 2, 3],
            freq: base * r,
            at: 0.1 + i * 0.07,
            dur: 0.35,
            level: 0.06,
            wet: 0.4,
          });
        });
        break;
      case "popup":
        noiseHit(ctx, { dur: 0.08, level: 0.16, freq: 1200, q: 0.6, wet: 0.1 });
        sweep(ctx, { at: 0.03, dur: 0.2, from: 400, to: 2400, level: 0.07, q: 0.8, wet: 0.2 });
        voice(ctx, {
          type: "sine",
          partials: [1, 3, 4.2],
          freq: base * 1.5,
          at: 0.2,
          dur: 0.8,
          level: 0.07,
          wet: 0.6,
        });
        voice(ctx, {
          type: "sine",
          partials: [1, 3, 4.2],
          freq: base * 2,
          at: 0.28,
          dur: 0.8,
          level: 0.05,
          wet: 0.6,
        });
        break;
      case "ui-hover":
        voice(ctx, { type: "sine", freq: 1760, dur: 0.05, level: 0.018, wet: 0.15, attack: 0.002 });
        break;
      case "ui-pick":
        voice(ctx, {
          type: "sine",
          partials: [1, 2],
          freq: 880,
          to: 1046,
          dur: 0.09,
          level: 0.06,
          wet: 0.2,
        });
        noiseHit(ctx, { dur: 0.012, level: 0.04, freq: 5200, type: "highpass", wet: 0 });
        break;
      case "ui-go":
        voice(ctx, { type: "triangle", freq: 392, to: 784, dur: 0.13, level: 0.08, wet: 0.25 });
        sweep(ctx, { dur: 0.16, from: 900, to: 3600, level: 0.05, q: 0.6, wet: 0.2 });
        break;
      case "ui-next":
        voice(ctx, { type: "sine", freq: 660, dur: 0.06, level: 0.05, wet: 0.2 });
        voice(ctx, { type: "sine", freq: 990, at: 0.055, dur: 0.1, level: 0.05, wet: 0.3 });
        break;
      case "hurt":
        voice(ctx, { type: "sine", freq: 196, to: 98, dur: 0.26, level: 0.3, wet: 0.1 });
        noiseHit(ctx, { dur: 0.09, level: 0.18, freq: 900, q: 0.5, type: "lowpass", wet: 0.1 });
        voice(ctx, {
          type: "triangle",
          freq: 330,
          to: 262,
          at: 0.04,
          dur: 0.2,
          level: 0.06,
          wet: 0.25,
        });
        break;
      case "defeat":
        noiseHit(ctx, { dur: 0.2, level: 0.2, freq: 1400, q: 0.5, wet: 0.3 });
        voice(ctx, { type: "sine", freq: 110, to: 48, dur: 0.34, level: 0.34, wet: 0.1 });
        [1, 1.5, 2, 3].forEach((r, i) => {
          voice(ctx, {
            type: "sine",
            partials: [1, 2.76],
            freq: base * r,
            at: 0.06 + i * 0.05,
            dur: 0.5,
            level: 0.05,
            wet: 0.6,
          });
        });
        break;
      case "flee":
        sweep(ctx, { dur: 0.3, from: 2200, to: 500, level: 0.09, q: 0.7, rise: false, wet: 0.3 });
        voice(ctx, { type: "sine", freq: 520, to: 300, dur: 0.26, level: 0.05, wet: 0.3 });
        break;
      case "rank": {
        const lv = opts.rank === "S" ? 4 : opts.rank === "A" ? 3 : opts.rank === "B" ? 2 : 1;
        voice(ctx, { type: "sine", freq: 120, to: 50, dur: 0.3, level: 0.45, wet: 0.1 });
        noiseHit(ctx, { dur: 0.1, level: 0.25, freq: 800, type: "lowpass", wet: 0.15 });
        [1, 1.25, 1.5, 2, 2.5].slice(0, lv + 1).forEach((r, i) => {
          voice(ctx, {
            type: "sine",
            partials: [1, 2.76, 5.4],
            freq: base * r,
            at: 0.12 + i * 0.08,
            dur: 1 + lv * 0.2,
            level: 0.06,
            wet: 0.6,
          });
        });
        if (lv >= 3) {
          sweep(ctx, { at: 0.1, dur: 0.6, from: 500, to: 5200, level: 0.06, wet: 0.5 });
        }
        break;
      }
      case "heal":
        [1, 1.25, 1.5].forEach((r, i) => {
          voice(ctx, {
            type: "sine",
            partials: [1, 2],
            freq: 660 * r,
            at: i * 0.07,
            dur: 0.4,
            level: 0.07,
            wet: 0.5,
          });
        });
        sweep(ctx, { dur: 0.3, from: 700, to: 3000, level: 0.04, q: 0.6, wet: 0.4 });
        break;
      case "skill-ready":
        voice(ctx, {
          type: "sine",
          partials: [1, 2.76],
          freq: 1318,
          dur: 0.35,
          level: 0.06,
          wet: 0.5,
        });
        voice(ctx, {
          type: "sine",
          partials: [1, 2.76],
          freq: 1760,
          at: 0.09,
          dur: 0.5,
          level: 0.06,
          wet: 0.6,
        });
        break;
      case "skill":
        sweep(ctx, { dur: 0.25, from: 300, to: 4200, level: 0.1, q: 0.8, wet: 0.3 });
        voice(ctx, { type: "triangle", freq: base, to: base * 2, dur: 0.2, level: 0.1, wet: 0.3 });
        [1, 1.5, 2].forEach((r, i) => {
          voice(ctx, {
            type: "sine",
            partials: [1, 2.76, 5.4],
            freq: base * 2 * r,
            at: 0.18 + i * 0.05,
            dur: 0.7,
            level: 0.05,
            wet: 0.6,
          });
        });
        break;
      case "guard":
        voice(ctx, {
          type: "sine",
          partials: [1, 2.4, 5.1],
          freq: 880,
          dur: 0.5,
          level: 0.12,
          wet: 0.5,
        });
        noiseHit(ctx, { dur: 0.04, level: 0.16, freq: 2600, q: 2, wet: 0.2 });
        voice(ctx, { type: "sine", freq: 150, to: 90, dur: 0.16, level: 0.2, wet: 0.1 });
        break;
      case "down":
        voice(ctx, { type: "sine", freq: 160, to: 46, dur: 0.6, level: 0.36, wet: 0.15 });
        noiseHit(ctx, {
          at: 0.1,
          dur: 0.22,
          level: 0.18,
          freq: 500,
          q: 0.5,
          type: "lowpass",
          wet: 0.2,
        });
        [1, 0.84, 0.75].forEach((r, i) => {
          voice(ctx, {
            type: "triangle",
            freq: 392 * r,
            at: 0.12 + i * 0.16,
            dur: 0.34,
            level: 0.06,
            wet: 0.4,
          });
        });
        break;
      case "tally":
        voice(ctx, {
          type: "sine",
          freq: 1318 * (1 + (opts.n || 0) * 0.06),
          dur: 0.05,
          level: 0.035,
          wet: 0.2,
        });
        break;
      default:
        return false;
    }
    return true;
  }

  /* ───────────────────────── Award Playback ───────────────────────── */

  function hudAnchor(kind: string): Element | null {
    if (!doc) {
      return null;
    }
    const targetKind = kind === "seals" ? "seals" : kind === "shards" ? "shards" : "stars";
    return doc.querySelector(`[data-game-hud="${targetKind}"]`);
  }

  function pulse(node: Element, delay: number): void {
    try {
      if (settings().reduced || typeof node.animate !== "function") {
        return;
      }
      node.animate(
        [
          { transform: "scale(1)" },
          { transform: "scale(1.09)", offset: 0.28 },
          { transform: "scale(1)" },
        ],
        {
          duration: 460,
          delay: delay * 1000,
          easing: "cubic-bezier(.2,.8,.2,1)",
          composite: "add",
        },
      );
    } catch {
      // Ignore if WAAPI composite add is unsupported.
    }
  }

  function countUp(node: HTMLElement, to: number, ms = 520): void {
    if (!(to > 1)) {
      node.textContent = `+${to}`;
      return;
    }
    const t0 = performance.now();
    const step = () => {
      const k = Math.min(1, (performance.now() - t0) / ms);
      const e = 1 - (1 - k) ** 3;
      node.textContent = `+${Math.round(to * e)}`;
      if (k < 1) {
        setTimeout(step, 33);
      }
    };
    node.textContent = "+0";
    step();
  }

  function iconFor(kind: string): HTMLSpanElement {
    const i = makeEl("span", "pk-award__icon");
    i.innerHTML = FX_AWARD_ICONS[kind] || FX_AWARD_ICONS.badge || "";
    return i;
  }

  function chip(award: FxAward, parts: FxAwardParts, level: FxAwardLevel): void {
    const host = layer();
    let stack = host.querySelector<HTMLDivElement>(".pk-awards");
    if (!stack) {
      stack = makeEl("div", "pk-awards");
      host.append(stack);
    }
    const c = makeEl("div", "pk-award");
    c.dataset.level = level;
    c.dataset.kind = award.kind || "";
    c.style.setProperty("--k", FX_KIND_COLOR[award.kind] || "#DB1F74");
    c.append(iconFor(award.kind));
    const body = makeEl("div", "pk-award__body");
    const line = makeEl("div", "pk-award__line");
    if (parts.num != null) {
      const num = makeEl("b", "pk-award__num");
      line.append(num, makeEl("span", "pk-award__unit", parts.unit));
      countUp(num, parts.num);
    } else {
      line.append(makeEl("b", "pk-award__title", parts.title));
    }
    body.append(line);
    if (award.reason && award.reason !== parts.title) {
      body.append(makeEl("small", "pk-award__why", award.reason));
    }
    c.append(body);
    stack.append(c);
    while (stack.children.length > 4) {
      stack.firstElementChild?.remove();
    }
    setTimeout(
      () => {
        c.classList.add("is-out");
        setTimeout(() => c.remove(), 420);
      },
      level === "small" ? 1800 : 2800,
    );
  }

  function titleCard(award: FxAward, parts: FxAwardParts): void {
    const n = makeEl("div", "pk-award-title");
    n.style.setProperty("--k", FX_KIND_COLOR[award.kind] || "#d9a23c");
    const body = makeEl("div", "pk-award-title__body");
    body.append(
      makeEl(
        "small",
        "",
        award.kind === "levelup" ? "LEVEL UP" : award.kind === "awaken" ? "AWAKENING" : "REWARD",
      ),
      makeEl("strong", "pk-award-title__name", parts.title),
    );
    if (award.reason && award.reason !== parts.title) {
      body.append(makeEl("span", "pk-award-title__note", award.reason));
    }
    n.append(makeEl("i", "pk-award-title__rule"), body, makeEl("i", "pk-award-title__rule"));
    layer().append(n);
    setTimeout(() => n.remove(), 2100);
  }

  async function runAward(award: FxAward, opts: FxAwardOptions): Promise<boolean> {
    const s = settings();
    const level: FxAwardLevel =
      award.fx === "small" ||
      award.fx === "medium" ||
      award.fx === "big" ||
      award.fx === "cinematic"
        ? award.fx
        : "small";
    const parts = computeAwardParts(award);
    const from = opts.from
      ? targetPoint(opts.from)
      : { x: (winRef?.innerWidth || 1280) / 2, y: (winRef?.innerHeight || 720) * 0.42 };
    const anchor = hudAnchor(award.kind);
    const currency = Boolean(FX_UNIT[award.kind]);
    const kind =
      award.kind === "seals"
        ? "gold"
        : award.kind === "shards"
          ? "crystal"
          : opts.particle || "stars";
    const pal = opts.palette || FX_AWARD_PAL[award.kind] || resolveKind(kind).pal;

    if (level === "cinematic" && s.cine !== "off") {
      await cinematic(
        opts.preset ||
          (award.kind === "boss" ? "beam" : award.kind === "awaken" ? "spell" : "stamp"),
        {
          text: parts.title,
          sub: award.reason && award.reason !== parts.title ? award.reason : "",
          kicker: opts.kicker,
          art: opts.art,
          palette: opts.palette,
          particle: kind,
          form: opts.form,
        },
      );
      chip(award, parts, "big");
      return true;
    }
    if (level === "big") {
      sfx("levelup", opts);
      shake(0.5);
      void impact(from, { palette: pal, scale: 1.15 });
      void burst(kind, from, { scale: 1.2, palette: pal });
      titleCard(award, parts);
    } else if (level === "medium") {
      sfx("sparkle", opts);
      void burst(kind, from, { scale: 0.8, palette: pal });
    } else {
      sfx("coin", opts);
    }
    const travel = 0.55;
    if (anchor && currency) {
      void comet(from, anchor, {
        count: clamp(Math.round((award.amount || 1) * 1.2), 5, 28),
        travel,
        palette: pal,
      });
      pulse(anchor, travel);
    }
    chip(award, parts, level);
    await wait(level === "big" ? 900 : level === "medium" ? 420 : 160);
    return true;
  }

  function playAward(award: FxAward, opts: FxAwardOptions = {}): Promise<boolean> {
    if (!award || typeof award !== "object") {
      return Promise.resolve(false);
    }
    if (award.id && played.has(award.id)) {
      return Promise.resolve(false);
    }
    if (award.id) {
      played.add(award.id);
    }
    const job = awardQueue.then(() => runAward(award, opts)).catch(() => false);
    awardQueue = job;
    return job;
  }

  /* ───────────────────────── Settings UI Builder ───────────────────────── */

  function buildSettings(host: HTMLElement | null, h: FxSettingsUiHooks = {}): boolean {
    if (!host || !doc || host.querySelector(".pk-gamefx-settings")) {
      return true;
    }
    const wrap = makeEl("div", "pk-gamefx-settings");
    host.append(wrap);
    const rowOf = (label: string, hint: string) => {
      if (typeof h.row === "function") {
        return h.row(wrap, label, hint);
      }
      const item = makeEl("div", "pinkie-user-settings__row");
      const copy = makeEl("div", "pinkie-user-settings__row-copy");
      copy.append(makeEl("span", "pinkie-user-settings__row-title", label));
      if (hint) {
        copy.append(makeEl("span", "pinkie-user-settings__hint", hint));
      }
      const control = makeEl("div", "pinkie-user-settings__row-control");
      item.append(copy, control);
      wrap.append(item);
      return { item, copy, control };
    };
    const setPressed = (node: HTMLButtonElement, on: boolean) => {
      if (typeof h.setPressed === "function") {
        h.setPressed(node, on);
      } else {
        node.setAttribute("aria-pressed", String(Boolean(on)));
        node.classList.toggle("is-active", Boolean(on));
      }
    };
    const choice = (parent: HTMLElement, label: string, fn: () => void): HTMLButtonElement => {
      const b = makeEl("button", "pinkie-user-settings__choice", label);
      b.type = "button";
      b.addEventListener("click", fn);
      parent.append(b);
      return b;
    };

    const tierRow = rowOf("游戏特效", "学习台游戏的画面档位。只按你的选择，每台电脑效果都一样。");
    tierRow.item?.classList.add("pk-gamefx-tier-row");
    const tierGroup = makeEl(
      "div",
      "pinkie-user-settings__segments pinkie-user-settings__segments--wrap",
    );
    tierRow.control.append(tierGroup);
    const tierButtons: Array<[FxTierId, HTMLButtonElement]> = FX_TIER_ORDER.map((t) => [
      t,
      choice(tierGroup, FX_TIERS[t].label + (t === "cinematic" ? "（默认）" : ""), () => {
        setTier(t);
        paint();
      }),
    ]);
    const reducedNote = makeEl(
      "p",
      "pinkie-user-settings__soft-note pk-gamefx-reduced",
      "「减少动效」已打开：游戏特效按安静档播放。",
    );
    wrap.append(reducedNote);
    const details = makeEl("details", "pk-gamefx-custom");
    const summary = makeEl("summary", "", "自定义细项");
    details.append(summary);
    wrap.append(details);

    type ControlEntry =
      | { kind: "range"; input: HTMLInputElement; out: HTMLOutputElement }
      | { kind: "toggle" | "seg"; buttons: Array<[unknown, HTMLButtonElement]> };
    const controls: Partial<Record<FxFieldName, ControlEntry>> = {};

    for (const entry of FX_FIELD_UI) {
      const [field, label, kind, hint] = entry;
      const r = rowOf(label, hint);
      details.append(r.item);
      if (kind === "range") {
        const min = entry[5] ?? 0;
        const input = makeEl("input", "pk-gamefx-range");
        input.type = "range";
        input.min = String(Math.round(min * 100));
        input.max = "100";
        input.step = "5";
        input.setAttribute("aria-label", label);
        const out = makeEl("output", "pk-gamefx-range-value");
        input.addEventListener("input", () => {
          out.textContent = `${input.value}%`;
        });
        input.addEventListener("change", () => {
          setCustom(field, Number(input.value) / 100);
          paint();
        });
        r.control.append(input, out);
        controls[field] = { kind, input, out };
      } else if (kind === "toggle") {
        const g = makeEl("div", "pinkie-user-settings__segments");
        r.control.append(g);
        controls[field] = {
          kind,
          buttons: [
            [
              true,
              choice(g, "开", () => {
                setCustom(field, true);
                paint();
              }),
            ],
            [
              false,
              choice(g, "关", () => {
                setCustom(field, false);
                paint();
              }),
            ],
          ],
        };
      } else {
        const segOptions = entry[4];
        const g = makeEl("div", "pinkie-user-settings__segments");
        r.control.append(g);
        controls[field] = {
          kind,
          buttons: segOptions.map(([v, l]) => [
            v,
            choice(g, l, () => {
              setCustom(field, v);
              paint();
            }),
          ]),
        };
      }
    }

    const reset = makeEl(
      "button",
      "pinkie-user-settings__button pk-gamefx-reset",
      "恢复这一档的默认",
    );
    reset.type = "button";
    reset.addEventListener("click", () => {
      setTier(settings().tier);
      paint();
    });
    details.append(reset);
    const note = makeEl(
      "p",
      "pinkie-user-settings__soft-note",
      "我们在 M1 8GB 上测试用「标准」档；电影级最好看，旧电脑上可能掉帧，但画面一样。",
    );
    details.append(note);

    function paint(): void {
      const s = settings();
      for (const [t, b] of tierButtons) {
        setPressed(b, s.tier === t);
      }
      reducedNote.hidden = !s.reduced;
      for (const field of FX_FIELDS) {
        const ctrl = controls[field];
        if (!ctrl) {
          continue;
        }
        if (ctrl.kind === "range") {
          ctrl.input.value = String(Math.round(Number(s[field]) * 100));
          ctrl.out.textContent = `${ctrl.input.value}%`;
          ctrl.input.disabled = s.reduced;
        } else {
          for (const [v, b] of ctrl.buttons) {
            setPressed(b, s[field] === v);
            b.disabled = s.reduced;
          }
        }
      }
      const customCount = Object.keys(s.custom).length;
      summary.textContent = customCount ? `自定义细项（改了 ${customCount} 项）` : "自定义细项";
      for (const [, b] of tierButtons) {
        b.disabled = s.reduced;
      }
    }

    paint();
    winRef?.addEventListener("pinkie:gamefx-settings", paint);
    cleanups.push(() => winRef?.removeEventListener("pinkie:gamefx-settings", paint));
    return true;
  }

  /* ───────────────────────── Lifecycle Listeners ───────────────────────── */

  if (winRef) {
    const onPointerDown = () => {
      audio.gesture = true;
      const c = ensureAudio();
      if (c?.state === "suspended" && !doc?.hidden) {
        void c.resume().catch(() => undefined);
      }
    };
    const onKeyDown = () => {
      audio.gesture = true;
    };
    const onBlur = () => {
      if (audio.ctx?.state === "running") {
        void audio.ctx.suspend().catch(() => undefined);
      }
    };
    const onFocus = () => {
      if (audio.ctx?.state === "suspended" && audio.gesture && !doc?.hidden) {
        void audio.ctx.resume().catch(() => undefined);
      }
    };
    const onStorage = (event: StorageEvent) => {
      if (event.key === GAMEFX_STORAGE_KEY || event.key === MOTION_STORAGE_KEY) {
        applySettings();
        dispatchSettings();
      }
    };
    const onMotionChange = () => {
      applySettings();
      dispatchSettings();
    };
    const onDeskUnmount = () => {
      // The desk is still attached here, before its own animation teardown.
      if (st.hitUntil) {
        endHitstop();
      }
    };
    winRef.addEventListener("pointerdown", onPointerDown, true);
    winRef.addEventListener("keydown", onKeyDown, true);
    winRef.addEventListener("blur", onBlur);
    winRef.addEventListener("focus", onFocus);
    winRef.addEventListener("storage", onStorage);
    winRef.addEventListener("pinkie:motion-change", onMotionChange);
    winRef.addEventListener("pinkie:study-desk-unmount", onDeskUnmount);
    cleanups.push(() => {
      winRef.removeEventListener("pointerdown", onPointerDown, true);
      winRef.removeEventListener("keydown", onKeyDown, true);
      winRef.removeEventListener("blur", onBlur);
      winRef.removeEventListener("focus", onFocus);
      winRef.removeEventListener("storage", onStorage);
      winRef.removeEventListener("pinkie:motion-change", onMotionChange);
      winRef.removeEventListener("pinkie:study-desk-unmount", onDeskUnmount);
    });
  }

  if (doc) {
    const onVisChange = () => {
      st.hidden = doc.hidden;
      if (doc.hidden) {
        if (st.raf && winRef) {
          winRef.cancelAnimationFrame(st.raf);
          st.raf = 0;
        }
        stats.rafActive = false;
        st.cine?.done(true);
        st.aliveUntil = st.time;
        st.shake = null;
        if (audio.ctx?.state === "running") {
          void audio.ctx.suspend().catch(() => undefined);
        }
      } else if (st.active) {
        kick();
      }
    };
    doc.addEventListener("visibilitychange", onVisChange);
    cleanups.push(() => doc.removeEventListener("visibilitychange", onVisChange));
  }

  function forceTier(t: FxTierId | ""): void {
    forcedTier = isFxTierId(t) ? t : "";
    applySettings();
  }

  function setTimeScale(k = 1): void {
    st.timeScale = k;
    if (doc && typeof doc.getAnimations === "function") {
      for (const a of doc.getAnimations()) {
        const eff = a.effect as KeyframeEffect | null;
        if (eff?.target instanceof Element && eff.target.closest(".pk-gamefx-layer")) {
          a.playbackRate = k;
        }
      }
    }
  }

  function getStats(): FxStats {
    const live = st.time < st.aliveUntil;
    return {
      frames: stats.frames,
      rafActive: stats.rafActive,
      lastFrameAt: stats.lastFrameAt,
      contexts: stats.contexts,
      fallback: stats.fallback,
      fallbackReason: stats.fallbackReason,
      contextLost: stats.contextLost,
      alive: live,
      cine: Boolean(st.cine),
      scene: st.active?.name || "",
      time: st.time,
      webgl: Boolean(st.renderer),
    };
  }

  function getFps(sinceMs = 2000): FxFpsStats {
    const now = performance.now();
    const ts = stats.frameTimes.filter((t) => t >= now - sinceMs);
    if (ts.length < 3) {
      return { median: 0, p5: 0, frames: ts.length };
    }
    const dts = ts
      .slice(1)
      .map((t, i) => t - (ts[i] ?? t))
      .toSorted((a, b) => a - b);
    const med = dts[Math.floor(dts.length / 2)] || 16.67;
    const p95 = dts[Math.floor(dts.length * 0.95)] || 16.67;
    return { median: Math.round(1000 / med), p5: Math.round(1000 / p95), frames: ts.length };
  }

  function destroy(): void {
    if (st.hitUntil) {
      endHitstop();
    }
    if (st.raf && winRef) {
      winRef.cancelAnimationFrame(st.raf);
      st.raf = 0;
    }
    stats.rafActive = false;
    st.cine?.done(true);
    closeScene();
    for (const fn of cleanups.splice(0)) {
      fn();
    }
    if (audio.ctx) {
      void audio.ctx.close?.().catch(() => undefined);
      audio.ctx = null;
      audio.master = null;
      audio.wet = null;
    }
    st.layer?.remove();
    st.layer = null;
    st.canvas = null;
    st.renderer = null;
  }

  const tiers: FxTierEntry[] = FX_TIER_ORDER.map((id) => Object.assign({ id }, FX_TIERS[id]));

  const api: StudyGameFxEngine = {
    burst,
    hit,
    comet,
    sigil,
    impact,
    hitstop,
    shake,
    cinematic,
    scene,
    registerScene,
    closeScene,
    setTier,
    setCustom,
    settings,
    playAward,
    sfx,
    setFormTimbre,
    buildSettings,
    kinds: FX_KIND_IDS,
    hits: FX_HIT_IDS,
    presets: FX_PRESETS,
    presetLabel: FX_PRESET_LABEL,
    presetEn: FX_PRESET_EN,
    presetTiming: FX_PRESET_TIMING,
    tiers,
    ensure,
    loadThree,
    loadAddons,
    layer,
    base: baseUrl,
    forceTier,
    getRenderer: () => st.renderer,
    kick,
    setTimeScale,
    stats: getStats,
    fps: getFps,
    destroy,
  };

  if (options.autoApply !== false) {
    applySettings();
  }

  return api;
}
