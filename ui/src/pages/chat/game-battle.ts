// K6-22 (game-battle): deterministic rules lifted from super-pinkie
// ui/injections/laolao-game-battle.js. The injection is a DOM arena with blood
// bars, combo pops and ult cinematics; this module keeps only the pure,
// testable parts so native UI can drive the same numbers without DOM hooks:
//   - ultThreshold: how many combo hits charge the ult.
//   - comboGauge: gauge fill fraction and full flag.
//   - GUARDIAN_SPECIES / REGION_NAME / LEVEL_TONE: region + species tables.
//   - regionGuardianEnemy: guardian enemy built from a world node.
//   - monsterNote: hunt note wording (game-battle.js is hotspot #28, so the raw
//     injection's wording — including the offline "not a capture" case — is
//     preserved verbatim).
//
// No DOM access, no timers, no window globals.

export const ULT_TITLE: Readonly<Record<string, string>> = {
  burst: "新星",
  slash: "一闪",
  spell: "星阵",
  curtain: "谢幕",
  ink: "泼墨",
  warp: "跃迁",
  rain: "星落",
  stamp: "落印",
  beam: "天光",
};

export const GUARDIAN_SPECIES: Readonly<Record<string, string>> = {
  listening: "echo-bat",
  vocab: "block-golem",
  grammar: "ink-slime",
  reading: "bookworm",
  translation: "lost-crane",
  writing: "inkpot-imp",
  other: "fog-puff",
};

export const REGION_NAME: Readonly<Record<string, string>> = {
  listening: "听力港",
  vocab: "词汇森林",
  grammar: "语法工坊",
  reading: "阅读图书馆",
  translation: "翻译桥",
  writing: "写作塔",
  other: "迷雾",
};

/** Six-entry tone ramp; slot 0 is intentionally empty (level 0 = no tone). */
export const LEVEL_TONE: readonly string[] = [
  "",
  "#8FA8C8",
  "#C99A4A",
  "#C8577A",
  "#8E5BD8",
  "#E2C07A",
];

const DEFAULT_ULT_THRESHOLD = 10;

type FormLike = { bonus?: { kind?: unknown; value?: unknown } | null } | null | undefined;

/** Combo hits needed to charge the ult; a form's ultThreshold bonus overrides 10. */
export function ultThreshold(form: FormLike): number {
  const bonus = form?.bonus;
  if (bonus?.kind !== "ultThreshold") {
    return DEFAULT_ULT_THRESHOLD;
  }
  const value = Number(bonus.value);
  return Number.isFinite(value) && value > 0 ? value : DEFAULT_ULT_THRESHOLD;
}

export type ComboGauge = { fill: number; full: boolean };

/**
 * Gauge fraction in [0, 1]. Mirrors the injection's
 * `(combo % threshold || (combo ? threshold : 0)) / threshold`: a multiple of
 * the threshold shows a full gauge, and combo 0 shows empty.
 */
export function comboGauge(combo: number, threshold: number): ComboGauge {
  const span = Number.isFinite(threshold) && threshold > 0 ? threshold : DEFAULT_ULT_THRESHOLD;
  const count = Number.isFinite(combo) ? combo : 0;
  const remainder = count % span || (count ? span : 0);
  return {
    fill: remainder / span,
    full: count > 0 && count % span === 0,
  };
}

export type WorldNodeLike = { id?: unknown; name?: unknown; order?: unknown } | null | undefined;
export type RegionLike = { name?: unknown } | null | undefined;

export type GuardianEnemy =
  | {
      kind: "guard";
      id: string;
      species: string;
      name: string;
      level: number;
      note: string | undefined;
    }
  | { kind: "target"; name: string; level: 1 };

const TARGET_LABEL: Readonly<Record<string, string>> = {
  vocab: "纸靶 · 生词",
  notes: "纸靶 · 笔记",
};

/**
 * Resolve the enemy for a `guard` route: a world node becomes a guardian whose
 * species comes from the region (unknown regions fall back to "other"), level
 * rises every 3 node orders and is capped at 5. Without a node it is a paper
 * target named after the route source.
 */
export function regionGuardianEnemy(
  regionId: string,
  region?: RegionLike,
  node?: WorldNodeLike,
): GuardianEnemy {
  if (!node) {
    return { kind: "target", name: TARGET_LABEL[regionId] ?? "纸靶", level: 1 };
  }
  const key = regionId in GUARDIAN_SPECIES ? regionId : "other";
  const order = Number.isFinite(Number(node.order)) ? Number(node.order) : 0;
  return {
    kind: "guard",
    id: String(node.id ?? ""),
    species: GUARDIAN_SPECIES[key],
    name: `${String(region?.name || REGION_NAME[key])} · 守卫`,
    level: Math.min(5, 1 + Math.floor(order / 3)),
    note: node.name === undefined || node.name === null ? undefined : String(node.name),
  };
}

type MonsterLike = { wins?: unknown } | null | undefined;
type VariantLike = { source?: unknown } | null | undefined;

/**
 * Hunt note wording. A local (offline) variant reorders the questions and does
 * not count as a capture; otherwise show the win count and how many more wins
 * are needed (2 to capture, floored at 0). Returns null for a missing monster.
 */
export function monsterNote(m: MonsterLike, variant?: VariantLike): string | null {
  if (!m) {
    return null;
  }
  if (variant?.source === "local") {
    return "碧琪离线 · 原题换了顺序，这次不算收服";
  }
  const wins = Number(m.wins);
  if (!Number.isFinite(wins) || wins <= 0) {
    return "第一次讨伐";
  }
  return `已打赢 ${wins} 次 · 再赢 ${Math.max(0, 2 - wins)} 次收服`;
}
