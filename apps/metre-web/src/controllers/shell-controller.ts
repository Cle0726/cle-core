// K8-3 装配层：把已合入 main 的壳层 UI 纯逻辑模块（components/shell/、
// components/onboarding/、components/telemetry/、components/usage-popover/）组合成
// metre-app.ts 可以直接消费的单一状态控制器。零 DOM、零 window./document.、零第三方品牌词、
// 零对 metre-app.ts 或 components/ 源码的改动 —— 本文件只新增，不接线。
//
// 范围说明：components/shortcuts-help/ 已有自己的 ShortcutsHelpController（持有
// ShortcutRouter / FocusManager 依赖，自成一层，见该文件顶部注释），本控制器不重复包装它 ——
// 宿主按原样直接使用该控制器即可，避免重复造轮子。

import {
  catStatusLabel,
  STAGE_MIN_HEIGHT_PX,
  STAGE_RECAP_OVERLAP_PX,
  hasMultipleLines,
  monthLabel,
  RECAP_BAR_HEIGHT_PX,
  RECAP_BAR_STAGE_OVERLAP_PX,
  type CatStatus,
  type HomeStageModel,
  type RecapBarModel,
} from "../components/shell/index.js";
import {
  createMemoryOnboardingPreferenceStore,
  shouldShowOnboardingCard,
  dismissOnboardingCard,
  isChipNavKey,
  nextChipIndex,
  resolveChipPrompt,
  DEFAULT_CAPABILITY_NOTES,
  findCapabilityNote,
  type OnboardingPreferenceStore,
  type PromptChip,
  type ChipNavKey,
  type CapabilityNote,
} from "../components/onboarding/index.js";
import {
  accumulateUsage,
  cacheHitRatePercent,
  formatCostUsd,
  formatTokenCount,
  contextCapacityOf,
  contextCompactionHint,
  contextUsedPercent,
  contextWatermark,
  formatLatencyMs,
  latencySampleFromEvent,
  pushLatencySample,
  summarizeLatency,
  type UsageTotals,
  type UsageTurn,
  type ContextCapacity,
  type ContextCompactionBudget,
  type ContextWatermark,
  type LatencySample,
  type LatencySummary,
} from "../components/telemetry/index.js";
import {
  accumulateUsagePopoverTotals,
  buildUsagePopoverRows,
  formatUsagePopoverCostUsd,
  formatUsagePopoverTokenCount,
  isUsagePopoverEmpty,
  type UsagePopoverGroupBy,
  type UsagePopoverRow,
  type UsagePopoverTotals,
  type UsagePopoverTurn,
} from "../components/usage-popover/usage-popover-state.js";

export type {
  CatStatus,
  HomeStageModel,
  RecapBarModel,
  OnboardingPreferenceStore,
  PromptChip,
  ChipNavKey,
  CapabilityNote,
  UsageTotals,
  UsageTurn,
  ContextCapacity,
  ContextCompactionBudget,
  ContextWatermark,
  LatencySample,
  LatencySummary,
  UsagePopoverGroupBy,
  UsagePopoverRow,
  UsagePopoverTotals,
  UsagePopoverTurn,
};

/** Fixed rolling-window size for latency samples; mirrors the legacy capsule's bucket depth. */
const LATENCY_WINDOW_MAX_SAMPLES = 50;

export interface RecapBarViewModel {
  readonly monthLabel: string;
  readonly hasMultipleLines: boolean;
  readonly expanded: boolean;
  readonly heightPx: number;
  readonly stageOverlapPx: number;
}

export interface FormattedUsage {
  readonly input: string;
  readonly output: string;
  readonly cost: string;
  /** 0-100, or null when there is nothing to divide by. */
  readonly cacheHitRatePercent: number | null;
}

interface ShellControllerState {
  readonly recapExpanded: boolean;
  readonly chipFocusIndex: number;
  readonly usagePopoverGroupBy: UsagePopoverGroupBy;
  readonly usagePopoverExpanded: boolean;
}

const INITIAL_STATE: ShellControllerState = Object.freeze({
  recapExpanded: false,
  chipFocusIndex: 0,
  usagePopoverGroupBy: "session",
  usagePopoverExpanded: false,
});

/**
 * Unified, pure (no DOM/gateway) state controller for the Metre shell chrome
 * and its always-on telemetry surfaces. Composes the already-merged K8-3
 * pure-logic modules (home stage + recap bar, onboarding card, telemetry
 * capsules, usage popover) so `metre-app.ts` has a single integration point
 * instead of wiring each module's functions individually.
 *
 * Deliberately does not wrap `components/shortcuts-help/`'s own
 * `ShortcutsHelpController` -- see the file-level scope note above.
 */
export class ShellAndTelemetryController {
  private state: ShellControllerState = INITIAL_STATE;
  private readonly onboardingStore: OnboardingPreferenceStore;
  private usageTurns: UsageTurn[] = [];
  private latencyWindow: readonly LatencySample[] = [];

  constructor(onboardingStore?: OnboardingPreferenceStore) {
    this.onboardingStore = onboardingStore ?? createMemoryOnboardingPreferenceStore();
  }

  // ---- home stage ---------------------------------------------------------

  /** The Chinese status-strip label for a cat status; unknown statuses read as idle. */
  getCatStatusLabel(status: CatStatus | string): string {
    return catStatusLabel(status);
  }

  getStageMinHeightPx(): number {
    return STAGE_MIN_HEIGHT_PX;
  }

  getStageRecapOverlapPx(): number {
    return STAGE_RECAP_OVERLAP_PX;
  }

  // ---- recap bar ------------------------------------------------------------

  isRecapBarExpanded(): boolean {
    return this.state.recapExpanded;
  }

  /** Flips the recap bar's expanded/collapsed state and returns the new value. */
  toggleRecapBarExpanded(): boolean {
    this.state = { ...this.state, recapExpanded: !this.state.recapExpanded };
    return this.state.recapExpanded;
  }

  /** Handles the recap bar's close event: always collapses, never re-expands. */
  collapseRecapBar(): void {
    this.state = { ...this.state, recapExpanded: false };
  }

  /** Builds the display-ready view model for a `RecapBarModel`, folding in controller state. */
  getRecapBarViewModel(model: RecapBarModel): RecapBarViewModel {
    return {
      monthLabel: monthLabel(model.month),
      hasMultipleLines: hasMultipleLines(model),
      expanded: this.state.recapExpanded,
      heightPx: RECAP_BAR_HEIGHT_PX,
      stageOverlapPx: RECAP_BAR_STAGE_OVERLAP_PX,
    };
  }

  // ---- onboarding card ------------------------------------------------------

  shouldShowOnboardingCard(): boolean {
    return shouldShowOnboardingCard(this.onboardingStore);
  }

  dismissOnboardingCard(): void {
    dismissOnboardingCard(this.onboardingStore);
  }

  getCapabilityNotes(): readonly CapabilityNote[] {
    return DEFAULT_CAPABILITY_NOTES;
  }

  findCapabilityNote(id: string): CapabilityNote | null {
    return findCapabilityNote(DEFAULT_CAPABILITY_NOTES, id);
  }

  // ---- onboarding prompt chips -----------------------------------------------

  getChipFocusIndex(): number {
    return this.state.chipFocusIndex;
  }

  /** Sets the chip focus index directly, e.g. on pointer focus; clamped to the chip list. */
  setChipFocusIndex(chips: readonly PromptChip[], index: number): number {
    const clamped = chips.length === 0 ? 0 : Math.min(Math.max(index, 0), chips.length - 1);
    this.state = { ...this.state, chipFocusIndex: clamped };
    return clamped;
  }

  /** Moves chip focus for an arrow/Home/End keypress and returns the new index. */
  moveChipFocus(chips: readonly PromptChip[], key: string): number {
    if (!isChipNavKey(key)) {
      return this.state.chipFocusIndex;
    }
    const next = nextChipIndex(chips, this.state.chipFocusIndex, key);
    this.state = { ...this.state, chipFocusIndex: next };
    return next;
  }

  resolvePromptForChip(chips: readonly PromptChip[], chipId: string): string | null {
    return resolveChipPrompt(chips, chipId);
  }

  // ---- telemetry: usage -----------------------------------------------------

  /** Appends one turn's token/cost figures to the running total. */
  recordUsageTurn(turn: UsageTurn): void {
    this.usageTurns = [...this.usageTurns, turn];
  }

  resetUsage(): void {
    this.usageTurns = [];
  }

  getUsageTotals(): UsageTotals {
    return accumulateUsage(this.usageTurns);
  }

  getFormattedUsage(): FormattedUsage {
    const totals = this.getUsageTotals();
    return {
      input: formatTokenCount(totals.input),
      output: formatTokenCount(totals.output),
      cost: formatCostUsd(totals.costUsd),
      cacheHitRatePercent: cacheHitRatePercent(totals.cacheRead, totals.input),
    };
  }

  // ---- telemetry: context window ---------------------------------------------

  getContextCapacity(
    used: number | null | undefined,
    limit: number | null | undefined,
    options?: { approximate?: boolean; compactionBudget?: ContextCompactionBudget | null },
  ): ContextCapacity | null {
    return contextCapacityOf(used, limit, options);
  }

  getContextUsedPercent(capacity: ContextCapacity): number {
    return contextUsedPercent(capacity);
  }

  getContextWatermark(capacity: ContextCapacity): ContextWatermark {
    return contextWatermark(capacity);
  }

  getContextCompactionHint(capacity: ContextCapacity): string {
    return contextCompactionHint(capacity);
  }

  // ---- telemetry: latency ----------------------------------------------------

  /** Extracts a latency sample from a raw turn-completion event and folds it into the rolling window. */
  recordLatencyEvent(event: Record<string, unknown>): LatencySample | null {
    const sample = latencySampleFromEvent(event);
    if (sample) {
      this.latencyWindow = pushLatencySample(this.latencyWindow, sample, LATENCY_WINDOW_MAX_SAMPLES);
    }
    return sample;
  }

  resetLatency(): void {
    this.latencyWindow = [];
  }

  getLatencySummary(): LatencySummary {
    return summarizeLatency(this.latencyWindow);
  }

  formatLatency(ms: number | null | undefined): string {
    return formatLatencyMs(ms);
  }

  // ---- usage popover -----------------------------------------------------------

  getUsagePopoverGroupBy(): UsagePopoverGroupBy {
    return this.state.usagePopoverGroupBy;
  }

  setUsagePopoverGroupBy(groupBy: UsagePopoverGroupBy): void {
    this.state = { ...this.state, usagePopoverGroupBy: groupBy };
  }

  isUsagePopoverExpanded(): boolean {
    return this.state.usagePopoverExpanded;
  }

  /** Flips the usage popover's expanded/collapsed state and returns the new value. */
  toggleUsagePopoverExpanded(): boolean {
    this.state = { ...this.state, usagePopoverExpanded: !this.state.usagePopoverExpanded };
    return this.state.usagePopoverExpanded;
  }

  /** Builds the usage popover's grouped rows from raw turns, using the controller's current group-by. */
  getUsagePopoverRows(turns: readonly UsagePopoverTurn[]): readonly UsagePopoverRow[] {
    return buildUsagePopoverRows(turns, this.state.usagePopoverGroupBy);
  }

  isUsagePopoverEmptyFor(turns: readonly UsagePopoverTurn[]): boolean {
    return isUsagePopoverEmpty(this.getUsagePopoverRows(turns));
  }

  accumulateUsagePopoverTotals(turns: readonly UsagePopoverTurn[]): UsagePopoverTotals {
    return accumulateUsagePopoverTotals(turns);
  }

  formatUsagePopoverTokenCount(n: number | null | undefined): string {
    return formatUsagePopoverTokenCount(n);
  }

  formatUsagePopoverCostUsd(usd: number | null | undefined): string {
    return formatUsagePopoverCostUsd(usd);
  }
}
