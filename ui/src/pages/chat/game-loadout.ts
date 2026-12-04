// K6-22 (game-loadout): pure style-table lookup lifted from super-pinkie
// ui/injections/laolao-game-loadout.js. The injection applies equipped hit /
// particle / ult / result / cover styles to the game engine; this module keeps
// only the style tables and the id→style / equipped→style resolvers so native
// code can read the same data without DOM or engine hooks.
//
// No DOM, timers or window globals.

export type StylePalette = readonly [string, string, string];

export type HitStyle = { fx: string; pal: StylePalette; snd: string; tag: string };
export type ParticleStyle = { fx: string; pal: StylePalette; tag: string };
export type UltStyle = { fx: string; pal: StylePalette; tag: string };
export type ResultStyle = { pal: StylePalette; tag: string };
export type CoverStyle = { board: string; css: string; tag: string };

/** Hit styles: red-pen ink, starburst, bubbles, petals, neon, gold stamp. */
export const HIT: Readonly<Record<string, HitStyle>> = {
  ink: {
    fx: "ink",
    pal: ["#3A0D18", "#8C1730", "#E8314F"],
    snd: "hit-ink",
    tag: "红笔两道，墨点四溅",
  },
  star: {
    fx: "star",
    pal: ["#FFD36E", "#FF9BC8", "#FFF6DC"],
    snd: "hit-star",
    tag: "星芒炸开，一串玻璃响",
  },
  bubble: {
    fx: "bubble",
    pal: ["#9FE6FF", "#D9CBFF", "#FFFFFF"],
    snd: "hit-bubble",
    tag: "啵的一声，泡泡往上飘",
  },
  petal: {
    fx: "petal",
    pal: ["#FFC2DA", "#F27FB0", "#FFF2F7"],
    snd: "hit-petal",
    tag: "一道花风扫过去",
  },
  neon: {
    fx: "neon",
    pal: ["#FF3FD1", "#3FF3FF", "#B3FF3F"],
    snd: "hit-neon",
    tag: "霓虹电弧，合成器一声",
  },
  stamp: {
    fx: "stamp",
    pal: ["#5A0F16", "#C4122F", "#F2C35B"],
    snd: "hit-stamp",
    tag: "金印砸下，很重",
  },
};

/** Particle themes for defeat / celebration. */
export const PARTICLES: Readonly<Record<string, ParticleStyle>> = {
  sakura: { fx: "petals", pal: ["#FFC6DC", "#F08AB4", "#FFF2F7"], tag: "樱花纸片慢慢落" },
  snowfall: { fx: "snow", pal: ["#FFFFFF", "#CFE6FF", "#8FC6FF"], tag: "大片雪花，安静" },
  firefly: { fx: "embers", pal: ["#FFB24A", "#FFE08A", "#FF6A3A"], tag: "暖色火星往上升" },
  galaxy: { fx: "stars", pal: ["#B9A4FF", "#6FD3FF", "#FFF4D6"], tag: "星砂和光环" },
  notes: { fx: "notes", pal: ["#C46BFF", "#FF6FB7", "#7FD3FF"], tag: "声波一圈圈荡开" },
  coins: { fx: "coins", pal: ["#FFD25E", "#C8902A", "#FFF1C2"], tag: "金币翻着面弹出来" },
};

/** Ult cinematics. */
export const ULT: Readonly<Record<string, UltStyle>> = {
  curtain: { fx: "curtain", pal: ["#C4122F", "#F2C35B", "#FFF4DC"], tag: "红幕拉开，聚光灯" },
  ink: { fx: "ink", pal: ["#1E1620", "#5B4A5E", "#DB1F74"], tag: "一滴墨晕满全场" },
  warp: { fx: "warp", pal: ["#7B5CFF", "#3DE0C8", "#FFFFFF"], tag: "星线拉长，穿过去" },
  stamp: { fx: "stamp", pal: ["#C4122F", "#F2C35B", "#FFF4DC"], tag: "巨印从天而降" },
};

/** Result-card animations. */
export const RESULT: Readonly<Record<string, ResultStyle>> = {
  fireworks: { pal: ["#FF6FA8", "#FFD36E", "#7FD3FF"], tag: "五发烟花，各炸各的颜色" },
  ribbon: { pal: ["#DB1F74", "#F2C35B", "#FFF4DC"], tag: "两条缎带横着抖开" },
  "stamp-rain": { pal: ["#C4122F", "#8C1730", "#F2C35B"], tag: "一枚枚印章盖下来" },
  popup: { pal: ["#F7A8C8", "#8FC6FF", "#FFE08A"], tag: "像立体书一样翻开" },
};

/** Notebook cover skins (board colour + CSS background). */
export const COVER: Readonly<Record<string, CoverStyle>> = {
  sakura: {
    board: "#F08AB4",
    css: "radial-gradient(circle at 24% 20%,#fff 0 5%,transparent 6%),radial-gradient(circle at 70% 66%,#ffd9e8 0 7%,transparent 8%),linear-gradient(135deg,#FFC6DC,#F08AB4)",
    tag: "粉底，落樱",
  },
  night: {
    board: "#2A2157",
    css: "radial-gradient(circle at 30% 26%,#fff 0 1.4%,transparent 2%),radial-gradient(circle at 64% 44%,#fff 0 1%,transparent 1.6%),radial-gradient(circle at 78% 20%,#FFE08A 0 6%,transparent 7%),linear-gradient(160deg,#1B1740,#3B2A6B)",
    tag: "深蓝，一弯月",
  },
  kraft: {
    board: "#A67C52",
    css: "repeating-linear-gradient(90deg,rgba(90,60,30,.07) 0 2px,transparent 2px 6px),linear-gradient(135deg,#C9A277,#A67C52)",
    tag: "牛皮纸，粗纤维",
  },
  palace: {
    board: "#7A1426",
    css: "repeating-linear-gradient(45deg,rgba(242,195,91,.22) 0 2px,transparent 2px 12px),repeating-linear-gradient(-45deg,rgba(242,195,91,.22) 0 2px,transparent 2px 12px),linear-gradient(135deg,#8C1730,#5A0F16)",
    tag: "朱红，金线菱格",
  },
  ink: {
    board: "#D6CEC0",
    css: "radial-gradient(ellipse at 30% 70%,rgba(30,22,32,.75) 0 22%,transparent 46%),radial-gradient(ellipse at 74% 30%,rgba(30,22,32,.4) 0 14%,transparent 38%),linear-gradient(135deg,#F4EFE6,#DDD5C8)",
    tag: "宣纸，两团墨",
  },
  winter: {
    board: "#8FB6E8",
    css: "radial-gradient(circle at 22% 24%,#fff 0 3%,transparent 4%),radial-gradient(circle at 62% 60%,#fff 0 4%,transparent 5%),radial-gradient(circle at 80% 22%,#fff 0 2%,transparent 3%),linear-gradient(160deg,#CFE6FF,#8FB6E8)",
    tag: "浅蓝，初雪",
  },
};

export const STYLE_TABLES = Object.freeze({
  hit: HIT,
  particles: PARTICLES,
  ult: ULT,
  result: RESULT,
  cover: COVER,
});

export type StyleSlot = keyof typeof STYLE_TABLES;
export type ResolvedStyle = {
  slot: string;
  name: string;
  fx?: string;
  pal?: StylePalette;
  snd?: string;
  tag: string;
  board?: string;
  css?: string;
};

const isSlot = (value: string): value is StyleSlot => Object.hasOwn(STYLE_TABLES, value);

/** Split "slot:name" on the first colon (missing colon → ["", id]). */
export function splitStyleId(id: unknown): [string, string] {
  const value = String(id || "");
  const index = value.indexOf(":");
  return index < 0 ? ["", value] : [value.slice(0, index), value.slice(index + 1)];
}

/** Resolve a "slot:name" id to its table entry, tagged with slot + name; null if unknown. */
export function styleOf(id: unknown): ResolvedStyle | null {
  const [slot, name] = splitStyleId(id);
  if (!isSlot(slot)) {
    return null;
  }
  const table = STYLE_TABLES[slot] as Record<string, Omit<ResolvedStyle, "slot" | "name">>;
  const entry = table[name];
  return entry ? { slot, name, ...entry } : null;
}

type EquippedMap = Record<string, string | undefined> | null | undefined;

/** The equipped style for a slot, or null when nothing is equipped. */
export function equippedStyle(slot: string, equipped: EquippedMap): ResolvedStyle | null {
  const id = equipped?.[slot];
  return id ? styleOf(id) : null;
}

export type UltResolution = {
  preset: string;
  palette: StylePalette | undefined;
  item: boolean;
};

type FormUltLike = { ult?: unknown; palette?: StylePalette } | null | undefined;

/**
 * The ult cinematic to play: an equipped ult wins (item = true), otherwise the
 * form's own ult preset (defaults to "burst") with the form palette.
 */
export function ultOf(form: FormUltLike, equipped?: EquippedMap): UltResolution {
  const style = equippedStyle("ult", equipped);
  if (style) {
    return { preset: String(style.fx), palette: style.pal, item: true };
  }
  return {
    preset: typeof form?.ult === "string" && form.ult ? form.ult : "burst",
    palette: form?.palette,
    item: false,
  };
}
