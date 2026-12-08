/**
 * K6 model-picker (part 1, data only): the nine reasoning tiers — how a tier is carried
 * out on the current route, its description, the per-session tier choice and enhancement
 * storage, and the thinking level a model change falls back to / carries over.
 *
 * Ported 1:1 from super-pinkie `ui/injections/laolao-model-picker.js` (`normalizeMaterial`,
 * `routeKind`, `routeDescription(Raw)`, `selectedEnhancement` / `setEnhancement`,
 * `tierChoice` / `saveTierChoice` / `chosenTier`, `fallbackThinkingLevel`,
 * `carriedThinkingLevel`). The tier vocabulary, labels and `nativeTierFor` come from
 * `pages/chat/model-family-folding.ts`; nothing there is copied.
 *
 * The nine tiers belong to Pinkie, not to a provider's effort enum: the tier the user
 * picked is stored apart from the wire level actually sent. The two storage keys are
 * shared with the composer and the start page, so they must not change.
 *
 * Pure: storage and the session state are passed in. Wired into the picker by part 2.
 */
import {
  EFFORT_LEVEL_LABELS,
  EFFORT_MATERIAL_RANK,
  familyForSession,
  nativeTierFor,
  type ModelSelectionState,
  type ModelSession,
} from "../../pages/chat/model-family-folding.ts";

export type RouteKind = "native" | "fill" | "down";

export type TierStorage = Pick<Storage, "getItem" | "setItem" | "removeItem"> | null | undefined;

export const ENHANCEMENT_KEY_PREFIX = "laolao:reasoning-enhance:v1:";
export const TIER_CHOICE_KEY_PREFIX = "pinkie:effort-choice:v1:";

export const enhancementKey = (sessionKey: string): string => ENHANCEMENT_KEY_PREFIX + sessionKey;
export const tierChoiceKey = (sessionKey: string): string => TIER_CHOICE_KEY_PREFIX + sessionKey;

// ---------- tier vocabulary ----------

const FALLBACK_MATERIALS = ["off", "minimal", "low", "medium", "high", "xhigh", "max", "ultra"];

/**
 * Maps a native slider stop to a tier. Unknown ids fall back by position, conservatively:
 * missing metadata is not evidence that a five-stop slider ends at Ultra.
 */
export function normalizeMaterial(raw: unknown, index: number, count: number): string {
  const value = String(raw || "")
    .trim()
    .toLowerCase()
    .replace(/[\s_]+/g, "-");
  if (/^(off|none|disabled|false)$/.test(value)) {
    return "off";
  }
  if (/^(minimal|min|tiny)$/.test(value)) {
    return "minimal";
  }
  if (/^(low|light)$/.test(value)) {
    return "low";
  }
  if (/^(medium|med|standard|normal)$/.test(value)) {
    return "medium";
  }
  if (/^(high|strong)$/.test(value)) {
    return "high";
  }
  if (/^(xhigh|extra-high|extra-highest|very-high)$/.test(value)) {
    return "xhigh";
  }
  if (/^(adaptive|auto|dynamic)$/.test(value)) {
    return "adaptive";
  }
  if (/^(max|maximum)$/.test(value)) {
    return "max";
  }
  if (/^(ultra|extreme)$/.test(value)) {
    return "ultra";
  }
  return FALLBACK_MATERIALS[
    Math.min(index, Math.min(count - 1, FALLBACK_MATERIALS.length - 1))
  ] as string;
}

// ---------- route ----------

/**
 * How a tier is carried out on the current route: `native` = the model takes it directly;
 * `fill` = the gap upward is made up by process on the same model; `down` = the model
 * cannot go this low, so only the answer gets shorter.
 */
export function routeKind(level: string, natives: readonly string[]): RouteKind {
  if (!EFFORT_MATERIAL_RANK.has(level)) {
    return "native";
  }
  if (level === "max" || level === "ultra") {
    return "fill";
  }
  const pool = natives.filter((value) => EFFORT_MATERIAL_RANK.has(value));
  if (!pool.length || pool.includes(level)) {
    return "native";
  }
  if (level === "adaptive") {
    return "fill";
  }
  const nearest = nativeTierFor(level, pool);
  return (EFFORT_MATERIAL_RANK.get(nearest) ?? 0) > (EFFORT_MATERIAL_RANK.get(level) ?? 0)
    ? "down"
    : "fill";
}

function routeDescriptionRaw(level: string, natives: readonly string[]): string {
  const pool = natives.filter((value) => EFFORT_MATERIAL_RANK.has(value) && value !== "adaptive");
  const top = pool.at(-1) || "off";
  const bottom = pool[0] || "off";
  const name = (value: string): string => EFFORT_LEVEL_LABELS[value] || value;
  const kind = routeKind(level, natives);
  if (level === "max") {
    return "碧琪替当前模型多做一步：2 份独立起草（答题是两种解法，做东西是验收清单）+ 打开成品审稿，最多打回 2 轮";
  }
  if (level === "ultra") {
    return "碧琪替当前模型多做一步：3 份独立起草（各换一种做法）+ 打开成品审稿兼仲裁，最多打回 3 轮";
  }
  if (kind === "native") {
    return "当前模型原生支持这一档";
  }
  if (level === "adaptive") {
    return "按每条消息判断：动手的活和难题按 XHigh 做，写东西、做选择按 Medium 做，闲聊和一句话的问题按 Low 做（模拟）";
  }
  if (kind === "down") {
    return `当前模型最低只到 ${name(bottom)}；这一档让回答直接给结论、更快，动手的活仍做必要的一次验证（模拟）`;
  }
  if (level === "xhigh") {
    return `当前模型原生最高到 ${name(top)}；碧琪补 1 份独立起草 + 打开成品审稿，打回 1 轮（模拟）`;
  }
  // Mirrors DEPTH_LADDER in run-contract.mjs: Medium = understand first; High = that plus a
  // self-check before sending; below Medium nothing is added, the nearest native effort is used.
  if (level === "high") {
    return `当前模型原生最高到 ${name(top)}；碧琪先替它拆清要求，交之前再逐条核一遍（模拟）`;
  }
  if (level !== "medium") {
    return `当前模型没有这一档，按最接近的 ${name(nativeTierFor(level, pool))} 发送`;
  }
  return `当前模型原生最高到 ${name(top)}；碧琪先替它拆清要求，动手的活先列验收清单（模拟）`;
}

/**
 * What a tier does on the current route. `metre` is the injection's
 * `data-laolao-mode="metre"` check, passed in: Metre drops the assistant's name.
 */
export function routeDescription(level: string, natives: readonly string[], metre = false): string {
  const text = routeDescriptionRaw(level, natives);
  return metre
    ? text.replace(/碧琪替当前模型多做一步/g, "替当前模型多做一步").replace(/碧琪/g, "")
    : text;
}

// ---------- per-session storage ----------

/** `max` / `ultra` when the session runs an enhanced tier, else "". */
export function selectedEnhancement(storage: TierStorage, sessionKey: string): string {
  if (!sessionKey) {
    return "";
  }
  try {
    const value = storage?.getItem(enhancementKey(sessionKey));
    return value === "max" || value === "ultra" ? value : "";
  } catch {
    return "";
  }
}

/** Sets the enhanced tier; clearing it also forgets the tier choice. False when not saved. */
export function setEnhancement(storage: TierStorage, sessionKey: string, tier: string): boolean {
  if (!sessionKey) {
    return false;
  }
  try {
    if (tier) {
      storage?.setItem(enhancementKey(sessionKey), tier);
    } else {
      storage?.removeItem(enhancementKey(sessionKey));
      saveTierChoice(storage, sessionKey, null);
    }
    return true;
  } catch {
    return false;
  }
}

/** The tier picked on the slider, with the model and wire level it was saved against. */
export type TierChoice = { tier: string; model?: string; backend?: string };

export function tierChoice(storage: TierStorage, sessionKey: string): TierChoice | null {
  try {
    const value = JSON.parse(
      storage?.getItem(tierChoiceKey(sessionKey)) || "null",
    ) as TierChoice | null;
    return value && EFFORT_MATERIAL_RANK.has(value.tier) ? value : null;
  } catch {
    return null;
  }
}

export function saveTierChoice(
  storage: TierStorage,
  sessionKey: string,
  value: TierChoice | null,
): void {
  if (!sessionKey) {
    return;
  }
  try {
    if (value) {
      storage?.setItem(tierChoiceKey(sessionKey), JSON.stringify(value));
    } else {
      storage?.removeItem(tierChoiceKey(sessionKey));
    }
  } catch {
    // Persistence is optional in a private web view.
  }
}

/**
 * The stored tier, but only while it still matches the selected model and the wire level
 * the session actually runs; "" otherwise.
 */
export function chosenTier(
  storage: TierStorage,
  sessionKey: string,
  state: Pick<ModelSelectionState, "selectedModel" | "session"> | null | undefined,
): string {
  const value = tierChoice(storage, sessionKey);
  if (!value) {
    return "";
  }
  if (state?.selectedModel && value.model && value.model !== state.selectedModel) {
    return "";
  }
  const thinkingLevel = state?.session?.thinkingLevel;
  if (thinkingLevel && value.backend && value.backend !== thinkingLevel) {
    return "";
  }
  return value.tier;
}

// ---------- fallback level on a model change ----------

type ThinkingLevelOption = string | { id?: string | null } | null | undefined;

/** The session row as the picker sees it: the native level list is optional. */
export type TierSession = ModelSession & {
  thinkingLevels?: readonly ThinkingLevelOption[] | null;
  thinkingOptions?: readonly ThinkingLevelOption[] | null;
};

export type TierSelectionState = Omit<ModelSelectionState, "session"> & {
  session?: TierSession | null;
};

const sessionLevels = (session: TierSession | null | undefined): readonly ThinkingLevelOption[] =>
  session?.thinkingLevels?.length ? session.thinkingLevels : session?.thinkingOptions || [];

const levelId = (item: ThinkingLevelOption): string =>
  (typeof item === "string" ? item : item?.id) || "";

/**
 * The level the session effectively runs: the family endpoint's implied tier, else the
 * session level, its default, or the first native level.
 */
export function fallbackThinkingLevel(state: TierSelectionState | null | undefined): string {
  const session = state?.session;
  if (!state || !session) {
    return "";
  }
  const implied = session.model ? familyForSession(state)?.implied[session.model] : "";
  return (
    implied ||
    session.thinkingLevel ||
    session.thinkingDefault ||
    levelId(sessionLevels(session)[0]) ||
    ""
  );
}

/**
 * The level to carry into the next model. A model without native levels was forced to
 * "off"; that is not a choice to carry over.
 */
export function carriedThinkingLevel(state: TierSelectionState | null | undefined): string {
  const level = fallbackThinkingLevel(state);
  if (
    level === "off" &&
    state &&
    !familyForSession(state) &&
    !sessionLevels(state.session)
      .map(levelId)
      .some((item) => item && item !== "off")
  ) {
    return "";
  }
  return level;
}
