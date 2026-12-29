// Control UI side-by-side helpers: pure copy, pairing, capability and view-state
// rules for the "并排答" comparison. No DOM, storage or gateway access lives here;
// the chat UI wires these helpers into its paint loop and gateway calls.

import { stripMentionRefs } from "../../../../src/shared/chat-mention-refs.js";
import type { ModelCatalogEntry } from "../../api/types.ts";
import {
  buildQualifiedChatModelValue,
  normalizeChatModelProviderId,
} from "../../lib/chat/model-ref.ts";

export type SideBySideModelOption = {
  value: string;
  label: string;
};

/**
 * One {value, label} entry per catalog model; the label falls back to the id
 * when the catalog entry has no display name.
 *
 * The selection value comes from `model-ref.ts` (`buildQualifiedChatModelValue`,
 * the same call the model picker makes in `buildChatModelOptionFromLookup`), so
 * both selectors agree on the value of a given catalog entry and an id that
 * already carries its provider prefix is never double-qualified. The label
 * deliberately stays the legacy `name || id` mapping, without the cross-provider
 * name-collision qualification the model picker adds. A configured catalog can
 * include unavailable entries; exclude them from both the native selectors and
 * arm defaults.
 */
export function sideBySideModelOptionsFromCatalog(
  catalog: readonly ModelCatalogEntry[],
): SideBySideModelOption[] {
  return catalog
    .filter((entry) => entry.available !== false)
    .map((entry) => ({
      value: buildQualifiedChatModelValue(entry.id, entry.provider),
      label: entry.name || entry.id,
    }));
}

/**
 * Comparison key for a side-by-side model value: the availability key the model
 * picker matches on (`normalizeChatModelAvailabilityKey` in
 * `model-select-state.ts`), built on the `model-ref.ts` provider normalization,
 * so `arm()` compares a session or remembered value against the catalog options
 * without an exact string compare.
 */
/**
 * Qualified values of the catalog entries that are configured but unavailable.
 * They never become selectable options; a session or override that still points
 * at one keeps its value and is shown as such, marked and not re-selectable.
 */
export function sideBySideUnavailableModelValues(catalog: readonly ModelCatalogEntry[]): string[] {
  return catalog
    .filter((entry) => entry.available === false)
    .map((entry) => buildQualifiedChatModelValue(entry.id, entry.provider));
}

export function sideBySideModelValueKey(value: string): string {
  const normalized = String(value ?? "")
    .trim()
    .toLowerCase();
  const separator = normalized.indexOf("/");
  if (separator <= 0) {
    return normalized;
  }
  return `${normalizeChatModelProviderId(normalized.slice(0, separator))}/${normalized.slice(
    separator + 1,
  )}`;
}

export const SIDE_BY_SIDE_MESSAGES = {
  BUSY: "这轮跑完再改",
  WAIT: "先在上面的两栏里选一边，或者都不要，再发下一句",
  NO_ATTACH: "并排答这一版还不能带附件：先去掉附件，或者关掉并排答",
  PICK_TWO: "两边要选两个不同的模型",
} as const;

export const SIDE_BY_SIDE_KEY_RE =
  /^agent:[a-z\d][a-z\d_-]*:internal-session-effects:pinkie-side-[0-9a-f-]{36}-(?:left|right)$/i;

export const SIDE_BY_SIDE_SIDES = ["left", "right"] as const;
export type SideBySideSide = (typeof SIDE_BY_SIDE_SIDES)[number];

export const SIDE_BY_SIDE_LIVE_PHASES: ReadonlySet<string> = new Set([
  "starting",
  "running",
  "choosing",
]);

export const SIDE_BY_SIDE_OTHER_SEND_CLASSES = [
  "chat-send-btn--stop",
  "chat-send-btn--voice",
  "chat-send-btn--laolao-dictation",
  "chat-send-btn--queue",
] as const;

export const SIDE_BY_SIDE_COPY = {
  title: "并排答",
  sendLabel: "并排发送",
  noSession: "先打开一个会话",
  pickMissing: "再选右边的模型",
  start: "开始",
  cancel: "取消",
  dismiss: "知道了",
  stopAll: "两边都停",
  stop: "停",
  leftModel: "左边的模型",
  rightModel: "右边的模型",
  leftPlaceholder: "选左边的模型…",
  rightPlaceholder: "选右边的模型…",
  statusFinal: "答完了",
  statusFailed: "未完成",
  statusRunning: "答着…",
  failurePrefix: "这一边没答完：",
  failureFallback: "出错了",
  failureAborted: "这一边停下了，没答完",
  modelNotSaved: "这一边的模型没存成这个会话的模型，下一句还用原来的",
  unavailableSuffix: "（已不可用）",
  usageInput: "输入",
  usageOutput: "输出",
  usageTokens: "令牌",
  totalPrefix: "这一题两边一共",
} as const;

export const SIDE_BY_SIDE_UNSUPPORTED_MESSAGE = "当前内核暂不支持并排对比回答";

export const SIDE_BY_SIDE_PAIR_STORAGE_PREFIX = "pinkie.sideBySide.pair.";

export type SideBySideWords = {
  adopt: string;
  discard: string;
};

export const SIDE_BY_SIDE_WORDS: Record<"default" | "metre", SideBySideWords> = {
  default: {
    adopt: "用这一边继续",
    discard: "都不要，回到刚才",
  },
  metre: {
    adopt: "留下这一边",
    discard: "都不留，回到刚才",
  },
};

export type SideBySideModelPair = readonly [string, string];
export type SideBySideTexts = { left: string; right: string };

export type SideBySideTokenUsage = {
  inputTokens?: number | null;
  outputTokens?: number | null;
  totalTokens?: number | null;
};

export type SideBySideSideInfo = {
  key?: string;
  model?: string;
  status?: string;
  error?: string;
};

export type SideBySideView = {
  phase?: string;
  models?: readonly string[];
  sides?: Partial<Record<SideBySideSide, SideBySideSideInfo>>;
  usage?: {
    sides?: Partial<Record<SideBySideSide, SideBySideTokenUsage>>;
    total?: SideBySideTokenUsage;
  };
  message?: string;
  error?: string;
};

export function isSideBySideSessionKey(key: unknown): boolean {
  return SIDE_BY_SIDE_KEY_RE.test(String(key ?? ""));
}

export function isSideBySideLivePhase(phase: unknown): boolean {
  return typeof phase === "string" && SIDE_BY_SIDE_LIVE_PHASES.has(phase);
}

export function sideBySideWords(mode: string | null | undefined): SideBySideWords {
  return mode === "metre" ? SIDE_BY_SIDE_WORDS.metre : SIDE_BY_SIDE_WORDS.default;
}

export function sideBySidePairStorageKey(mode: string | null | undefined): string {
  return SIDE_BY_SIDE_PAIR_STORAGE_PREFIX + (mode || "default");
}

export function parseRememberedPair(rawJson: string | null | undefined): [string, string] | null {
  try {
    const pair: unknown = JSON.parse(rawJson || "null");
    return Array.isArray(pair) && pair.length === 2 ? [String(pair[0]), String(pair[1])] : null;
  } catch {
    return null;
  }
}

export function isValidModelPair(pick: readonly unknown[] | null | undefined): boolean {
  return Boolean(pick?.[0] && pick?.[1] && pick[0] !== pick[1]);
}

export function resolveInitialModelPair(
  currentModel: string | null | undefined,
  rememberedPair: readonly string[] | null | undefined,
): [string, string] {
  const last = rememberedPair ?? ["", ""];
  const left = currentModel || last[0] || "";
  const right = last.find((model) => model && model !== left) || "";
  return [left, right];
}

function textPart(part: unknown): string {
  if (part && typeof part === "object" && typeof (part as { text?: unknown }).text === "string") {
    return (part as { text: string }).text;
  }
  return "";
}

export function extractSideBySideText(message: unknown): string {
  if (!message) {
    return "";
  }
  if (typeof message === "string") {
    return message;
  }
  if (typeof message !== "object") {
    return "";
  }
  const record = message as { text?: unknown; content?: unknown };
  if (typeof record.text === "string") {
    return record.text;
  }
  if (typeof record.content === "string") {
    return record.content;
  }
  return Array.isArray(record.content) ? record.content.map(textPart).join("") : "";
}

export function extractLastAssistantSideBySideText(
  messages: readonly unknown[] | null | undefined,
): string {
  const list = Array.isArray(messages) ? messages : [];
  const last = list
    // oxlint-disable-next-line unicorn/prefer-array-find -- takes the last match via .at(-1)
    .filter((item) => {
      if (!item || typeof item !== "object") {
        return false;
      }
      const row = item as { role?: unknown; message?: { role?: unknown } | null };
      return (row.role || row.message?.role) === "assistant";
    })
    .at(-1) as { message?: unknown } | undefined;
  return extractSideBySideText(last?.message || last);
}

export function formatSideBySideTokens(n: unknown): string {
  return Number(n || 0).toLocaleString("zh-CN");
}

export function sideBySideAgentOf(key: unknown): string {
  const match = String(key).match(/^agent:([^:]+):/);
  return match?.[1] || "main";
}

export type SideBySideToggleState = {
  on: boolean;
  why: string;
  disabled: boolean;
};

export function computeSideBySideToggleState(input: {
  sessionKey?: string | null;
  armed?: boolean;
  comparing?: boolean;
  running?: boolean;
  supported?: boolean;
}): SideBySideToggleState {
  const on = input.supported !== false && Boolean(input.sessionKey) && Boolean(input.armed);
  const why =
    input.supported === false
      ? SIDE_BY_SIDE_UNSUPPORTED_MESSAGE
      : !input.sessionKey
        ? SIDE_BY_SIDE_COPY.noSession
        : input.comparing
          ? SIDE_BY_SIDE_MESSAGES.WAIT
          : input.running && !on
            ? SIDE_BY_SIDE_MESSAGES.BUSY
            : "";
  return { on, why, disabled: Boolean(why) };
}

export function isSideBySideOtherSendButton(
  classList: readonly string[] | null | undefined,
): boolean {
  return SIDE_BY_SIDE_OTHER_SEND_CLASSES.some((name) => Boolean(classList?.includes(name)));
}

export function computeSideBySideSendLabel(input: {
  classList?: readonly string[] | null;
  armed?: boolean;
  comparing?: boolean;
}): string | null {
  if (isSideBySideOtherSendButton(input.classList)) {
    return null;
  }
  if (input.comparing) {
    return SIDE_BY_SIDE_MESSAGES.WAIT;
  }
  if (input.armed) {
    return SIDE_BY_SIDE_COPY.sendLabel;
  }
  return "";
}

export function isSideBySideMethodMissing(error: unknown): boolean {
  const message = (error as { message?: unknown } | null | undefined)?.message;
  return /unknown method/i.test(String(message || error || ""));
}

export function sideBySideErrorMessage(error: unknown): string {
  const message = (error as { message?: unknown } | null | undefined)?.message;
  return String(message || error || "");
}

export function sideBySideSupportedAfterError(current: boolean, error: unknown): boolean {
  return isSideBySideMethodMissing(error) ? false : current;
}

export function sideBySideStartFailureMessage(error: unknown): string {
  return isSideBySideMethodMissing(error)
    ? SIDE_BY_SIDE_UNSUPPORTED_MESSAGE
    : sideBySideErrorMessage(error);
}

export function isSideBySideFailedStatus(status: unknown): boolean {
  return status === "error" || status === "aborted";
}

export function sideBySideStatusLabel(status: string): string {
  return status === "final"
    ? SIDE_BY_SIDE_COPY.statusFinal
    : isSideBySideFailedStatus(status)
      ? SIDE_BY_SIDE_COPY.statusFailed
      : SIDE_BY_SIDE_COPY.statusRunning;
}

export function sideBySideFailureReason(status: string, error?: string | null): string {
  if (!isSideBySideFailedStatus(status)) {
    return "";
  }
  return status === "error"
    ? `${SIDE_BY_SIDE_COPY.failurePrefix}${error || SIDE_BY_SIDE_COPY.failureFallback}`
    : SIDE_BY_SIDE_COPY.failureAborted;
}

export function isSideBySideAdoptDisabled(input: {
  busy?: boolean;
  phase?: string;
  status?: string;
}): boolean {
  return Boolean(input.busy) || input.phase === "starting" || input.status !== "final";
}

export function isSideBySideDiscardDisabled(input: { busy?: boolean; phase?: string }): boolean {
  return Boolean(input.busy) || input.phase === "starting";
}

export function hasSideBySideRunningSide(
  sides: SideBySideView["sides"] | null | undefined,
): boolean {
  return SIDE_BY_SIDE_SIDES.some((side) => sides?.[side]?.status === "running");
}

export function isSideBySideStopAllVisible(view: SideBySideView | null | undefined): boolean {
  return view?.phase !== "starting" && hasSideBySideRunningSide(view?.sides);
}

export function isSideBySideSideStopVisible(phase: string, status: string): boolean {
  return phase !== "starting" && status === "running";
}

export function isSideBySideActiveView(view: SideBySideView | null | undefined): boolean {
  return isSideBySideLivePhase(view?.phase);
}

export function shouldKeepSideBySideView(view: SideBySideView | null | undefined): boolean {
  return isSideBySideLivePhase(view?.phase) || view?.phase === "lost";
}

export function sideBySideViewFromStatus(
  view: SideBySideView | null | undefined,
): SideBySideView | null {
  return shouldKeepSideBySideView(view) ? (view ?? null) : null;
}

export function sideBySidePanelPhase(
  view: SideBySideView | null | undefined,
  picking: unknown,
): string {
  if (!view && picking) {
    return "pick";
  }
  return view?.phase || "";
}

export function sideBySideLostMessage(view: SideBySideView | null | undefined): string {
  return view?.message || view?.error || "";
}

export function sideBySideSideModel(
  view: SideBySideView | null | undefined,
  side: SideBySideSide,
  index: number,
): string {
  return view?.sides?.[side]?.model || view?.models?.[index] || "";
}

export function sideBySideModelLabel(
  model: string,
  names?: ReadonlyMap<string, string> | null,
): string {
  return names?.get(model) || model;
}

export function sideBySideQuestionFor(entryId: unknown, text: unknown): string {
  return entryId ? "" : stripMentionRefs(String(text || ""));
}

export type SideBySidePickHint = {
  text: string;
  invalid: boolean;
};

export function computeSideBySidePickHint(
  pick: readonly string[] | null | undefined,
): SideBySidePickHint {
  const same = Boolean(pick?.[0] && pick[0] === pick?.[1]);
  return {
    text: same ? SIDE_BY_SIDE_MESSAGES.PICK_TWO : !pick?.[1] ? SIDE_BY_SIDE_COPY.pickMissing : "",
    invalid: same,
  };
}

export type SideBySideSendDecision =
  | { action: "ignore" }
  | { action: "toast"; message: string }
  | { action: "start" };

export function decideSideBySideSend(input: {
  armed?: boolean;
  comparing?: boolean;
  running?: boolean;
  attachmentCount?: number;
  pick?: readonly string[] | null;
  text?: string;
}): SideBySideSendDecision {
  const text = String(input.text ?? "").trim();
  if (!text || (!input.comparing && !input.armed)) {
    return { action: "ignore" };
  }
  if (input.comparing) {
    return { action: "toast", message: SIDE_BY_SIDE_MESSAGES.WAIT };
  }
  if (input.running) {
    return { action: "toast", message: SIDE_BY_SIDE_MESSAGES.BUSY };
  }
  if ((input.attachmentCount ?? 0) > 0) {
    return { action: "toast", message: SIDE_BY_SIDE_MESSAGES.NO_ATTACH };
  }
  if (!isValidModelPair(input.pick)) {
    return { action: "toast", message: SIDE_BY_SIDE_MESSAGES.PICK_TWO };
  }
  return { action: "start" };
}

export function formatSideBySideUsageText(used: SideBySideTokenUsage | null | undefined): string {
  if (!used) {
    return "";
  }
  return (
    `${SIDE_BY_SIDE_COPY.usageInput} ${formatSideBySideTokens(used.inputTokens)} · ` +
    `${SIDE_BY_SIDE_COPY.usageOutput} ${formatSideBySideTokens(used.outputTokens)} ` +
    SIDE_BY_SIDE_COPY.usageTokens
  );
}

export function formatSideBySideTotalUsageText(
  total: SideBySideTokenUsage | null | undefined,
): string {
  if (!total) {
    return "";
  }
  return (
    `${SIDE_BY_SIDE_COPY.totalPrefix} ${formatSideBySideTokens(total.totalTokens)} ` +
    `${SIDE_BY_SIDE_COPY.usageTokens}（${SIDE_BY_SIDE_COPY.usageInput} ` +
    `${formatSideBySideTokens(total.inputTokens)} · ${SIDE_BY_SIDE_COPY.usageOutput} ` +
    `${formatSideBySideTokens(total.outputTokens)}）`
  );
}

export function sideBySideUsagePercent(usedTokens: unknown, totalTokens: unknown): number {
  const total = Number(totalTokens) || 0;
  return total ? Math.round((100 * (Number(usedTokens) || 0)) / total) : 0;
}

export function sideBySideAdoptNotice(
  result: { modelSaved?: boolean } | null | undefined,
): string | null {
  return result?.modelSaved === false ? SIDE_BY_SIDE_COPY.modelNotSaved : null;
}

export function sideBySideStateAfterAdopt(): { view: null; texts: SideBySideTexts } {
  return { view: null, texts: { left: "", right: "" } };
}

export function sideBySideStateAfterDiscard(): { view: null } {
  return { view: null };
}

export function createStartingSideBySideView(pair: SideBySideModelPair): SideBySideView {
  return {
    phase: "starting",
    models: [pair[0], pair[1]],
    sides: {
      left: { model: pair[0], status: "running" },
      right: { model: pair[1], status: "running" },
    },
  };
}
