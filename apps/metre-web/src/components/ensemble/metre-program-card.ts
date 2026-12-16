// K8-3/K8-4: standalone "节目单" (program) card -- a reusable Lit custom element that
// renders the plan step list for the whole conversation (done/active/stuck/pending),
// plus a compact per-voice metric strip (time span, elapsed duration, idle notice,
// active tool, failure reason, usage) when voice data is supplied.
//
// This component owns no DOM globals, no timers, and no network/gateway access: the
// host assembles plain view-model props (`ProgramStepItem[]`, `ProgramVoiceMetricItem[]`)
// shaped like `metre-board-client.ts`'s `MetreBoardPlanStepView`/`MetreBoardVoiceView`
// and passes them in. The view-model interfaces are declared locally (not imported from
// `src/gateway/` or `ui/src/`) so this frontend package stays free of both dependencies,
// the same separation `metre-ensemble-board.ts` uses.
//
// All exported pure helpers take an explicit `now: number` rather than reading
// `Date.now()` themselves, so they stay deterministic and easy to test.
//
// Scope note: this file and its test are the full extent of this PR. It is intentionally
// not wired into `metre-ensemble-board.ts`, `metre-app.ts`, `main.ts`, or any other K8
// surface -- that integration is later work.

import { LitElement, css, html, nothing, type TemplateResult } from "lit";
import { customElement, property } from "lit/decorators.js";

/** Lifecycle state for a single plan step. */
export type ProgramStepState = "done" | "active" | "stuck" | "pending";

/** One row in the "节目单" step list. */
export interface ProgramStepItem {
  readonly id: string;
  readonly text: string;
  readonly state: ProgramStepState;
}

/** Lifecycle mark for a single voice, mirroring `MetreBoardVoiceMark`. */
export type ProgramVoiceMark = "done" | "run" | "fail" | "wait";

/** Token/point usage for one voice, mirroring `MetreBoardUsageSummary`. */
export interface ProgramVoiceUsage {
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly totalTokens: number;
  readonly points: number;
}

/** One voice's metric row in the compact strip below the step list. */
export interface ProgramVoiceMetricItem {
  readonly threadId: string;
  readonly title: string;
  readonly mark: ProgramVoiceMark;
  readonly startedAt: number | null;
  readonly endedAt: number | null;
  readonly lastActiveAt?: number | null;
  readonly doingText?: string | null;
  readonly failReason?: string | null;
  readonly usage?: ProgramVoiceUsage | null;
}

// Match the K8-4 board projection: a voice is stale only after 90 seconds.
const STALE_VOICE_THRESHOLD_MS = 90_000;

// Keep the full JavaScript Date range, including zero and pre-epoch timestamps.
function isMetricTime(value: number | null): value is number {
  return typeof value === "number" && Number.isFinite(value) && Math.abs(value) <= 8.64e15;
}

const STEP_STATE_LABEL: Readonly<Record<ProgramStepState, string>> = Object.freeze({
  done: "已完成",
  active: "进行中",
  stuck: "卡住",
  pending: "待办",
});

function pad2(value: number): string {
  return value < 10 ? `0${value}` : String(value);
}

function formatHHMM(timestamp: number): string {
  const date = new Date(timestamp);
  return `${pad2(date.getHours())}:${pad2(date.getMinutes())}`;
}

/**
 * Formats the elapsed duration between `startedAt` and `endedAt` (or `now` while still
 * running) as Chinese-language text. Omit the duration if either endpoint is invalid.
 */
export function formatElapsedDuration(
  startedAt: number | null,
  endedAt: number | null,
  now: number,
): string {
  const end = endedAt ?? now;
  if (!isMetricTime(startedAt) || !isMetricTime(end)) {
    return "";
  }
  const elapsedMs = Math.max(0, end - startedAt);
  const totalSeconds = Math.floor(elapsedMs / 1000);
  if (totalSeconds < 60) {
    return `${totalSeconds}秒`;
  }
  const totalMinutes = Math.floor(totalSeconds / 60);
  if (totalMinutes < 60) {
    const seconds = totalSeconds % 60;
    return seconds > 0 ? `${totalMinutes}分${seconds}秒` : `${totalMinutes}分`;
  }
  const totalHours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  return `${totalHours}小时${pad2(minutes)}分`;
}

/**
 * Formats a voice's active time span as `"HH:MM–HH:MM"` when it has ended, or
 * `"HH:MM 起"` while it is still running. Omit spans with invalid endpoints.
 */
export function formatVoiceTimeSpan(startedAt: number | null, endedAt: number | null): string {
  if (!isMetricTime(startedAt) || (endedAt !== null && !isMetricTime(endedAt))) {
    return "";
  }
  const startLabel = formatHHMM(startedAt);
  if (endedAt !== null) {
    return `${startLabel}–${formatHHMM(endedAt)}`;
  }
  return `${startLabel} 起`;
}

/**
 * Returns an idle-time notice (e.g. `"5分钟没有动静"`) once `now - lastActiveAt` reaches
 * `thresholdMs`, or `null` when there is nothing to warn about (no `lastActiveAt`, or
 * still within the threshold). Never fabricates a number -- the minutes shown are always
 * derived from the real gap.
 */
export function formatIdleNotice(
  lastActiveAt: number | null,
  now: number,
  thresholdMs = 60_000,
): string | null {
  if (!isMetricTime(lastActiveAt) || !isMetricTime(now)) {
    return null;
  }
  const idleMs = now - lastActiveAt;
  if (idleMs < thresholdMs) {
    return null;
  }
  const minutes = Math.max(1, Math.floor(idleMs / 60_000));
  return `${minutes}分钟没有动静`;
}

function formatCompactCount(value: number): string {
  if (value >= 1000) {
    const compact = (value / 1000).toFixed(1).replace(/\.0$/, "");
    return `${compact}k`;
  }
  return String(value);
}

/**
 * Formats token/point usage as compact Chinese-adjacent text (e.g. `"1.2k tokens · 3点"`).
 * Returns `""` when usage is absent or genuinely all-zero -- a real zero is never
 * replaced with a placeholder, and a missing usage is never turned into a fake zero line.
 */
export function formatVoiceUsage(usage: ProgramVoiceUsage | null | undefined): string {
  if (!usage || (usage.totalTokens === 0 && usage.points === 0)) {
    return "";
  }
  const tokensLabel = `${formatCompactCount(usage.totalTokens)} tokens`;
  return usage.points > 0 ? `${tokensLabel} · ${usage.points}点` : tokensLabel;
}

@customElement("metre-program-card")
export class MetreProgramCard extends LitElement {
  @property({ attribute: false }) steps: readonly ProgramStepItem[] = [];
  @property({ attribute: false }) voices: readonly ProgramVoiceMetricItem[] = [];
  @property({ type: Boolean }) loading = false;
  @property({ type: Number }) now?: number;

  static override styles = css`
    :host {
      display: block;
      font-family: var(--metre-sans, sans-serif);
      color: var(--metre-text, #1b1a18);
      background: var(--metre-card, #ffffff);
      border: 1px solid var(--metre-line, #e4e2dc);
      border-radius: 8px;
    }
    .header {
      padding: 8px 12px;
      border-bottom: 1px solid var(--metre-line, #e4e2dc);
      font-weight: 600;
      font-size: 13px;
    }
    .loading,
    .empty {
      padding: 20px 12px;
      text-align: center;
      color: var(--metre-muted, #77736b);
      font-size: 13px;
    }
    .step-list {
      list-style: none;
      margin: 0;
      padding: 0;
    }
    .step-item {
      display: flex;
      align-items: center;
      gap: 8px;
      padding: 6px 12px;
      border-bottom: 1px solid var(--metre-line, #e4e2dc);
    }
    .step-item:last-child {
      border-bottom: none;
    }
    .step-text {
      flex: 1;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    .step-tag {
      font-size: 11px;
      padding: 1px 8px;
      border-radius: 999px;
      border: 1px solid var(--metre-line, #e4e2dc);
      flex-shrink: 0;
    }
    .step-tag--done {
      color: var(--metre-ok, #3f7a4b);
      border-color: var(--metre-ok, #3f7a4b);
    }
    .step-tag--active {
      color: var(--metre-accent, #2f4bb0);
      border-color: var(--metre-accent, #2f4bb0);
      background: var(--metre-accent-soft, rgba(47, 75, 176, 0.1));
    }
    .step-tag--stuck {
      color: var(--metre-danger, #a8432f);
      border-color: var(--metre-danger, #a8432f);
    }
    .step-tag--pending {
      color: var(--metre-muted, #77736b);
    }
    .voice-strip {
      display: flex;
      flex-direction: column;
      border-top: 1px solid var(--metre-line, #e4e2dc);
      background: var(--metre-surface-2, #f5f4f1);
    }
    .voice-metric {
      display: flex;
      flex-wrap: wrap;
      align-items: baseline;
      gap: 6px 10px;
      padding: 6px 12px;
      font-size: 12px;
      font-family: var(--metre-mono, ui-monospace, monospace);
    }
    .voice-metric:not(:last-child) {
      border-bottom: 1px solid var(--metre-line, #e4e2dc);
    }
    .voice-title {
      font-family: var(--metre-sans, sans-serif);
      font-weight: 600;
      font-size: 12px;
      flex-shrink: 0;
    }
    .voice-span,
    .voice-elapsed,
    .voice-doing,
    .voice-usage {
      color: var(--metre-muted, #77736b);
    }
    .voice-idle {
      color: var(--metre-warn, #9a4a1f);
    }
    .voice-fail {
      color: var(--metre-danger, #a8432f);
    }
  `;

  override render(): TemplateResult {
    return html`
      <div class="header">节目单</div>
      ${this.renderSteps()}
      ${this.voices.length > 0 ? this.renderVoiceStrip() : nothing}
    `;
  }

  private renderSteps(): TemplateResult {
    if (this.loading && this.steps.length === 0) {
      return html`<div class="loading" role="status">正在读取</div>`;
    }
    if (!this.loading && this.steps.length === 0) {
      return html`<div class="empty">暂无节目安排</div>`;
    }
    return html`
      <ol class="step-list">
        ${this.steps.map((step) => this.renderStep(step))}
      </ol>
    `;
  }

  private renderStep(step: ProgramStepItem): TemplateResult {
    return html`
      <li class="step-item" data-step-id=${step.id}>
        <span class="step-text">${step.text}</span>
        <span class=${`step-tag step-tag--${step.state}`}>${STEP_STATE_LABEL[step.state]}</span>
      </li>
    `;
  }

  private renderVoiceStrip(): TemplateResult {
    // The board already refreshes its snapshot. Sample one clock for all rows per render.
    const now = this.now ?? Date.now();
    return html`
      <div class="voice-strip">${this.voices.map((voice) => this.renderVoiceMetric(voice, now))}</div>
    `;
  }

  private renderVoiceMetric(voice: ProgramVoiceMetricItem, now: number): TemplateResult {
    const running = voice.mark === "run" && voice.endedAt === null;
    // A quiet voice can have a start but no end. Only a running voice has an open span.
    const start = running || voice.endedAt !== null ? voice.startedAt : null;
    const timeSpan = formatVoiceTimeSpan(start, voice.endedAt);
    const elapsed = formatElapsedDuration(start, voice.endedAt, now);
    const lastActiveAt = voice.lastActiveAt ?? null;
    const idleNotice =
      running && lastActiveAt !== null && now - lastActiveAt > STALE_VOICE_THRESHOLD_MS
        ? formatIdleNotice(lastActiveAt, now)
        : null;
    const usageText = formatVoiceUsage(voice.usage);
    return html`
      <div class="voice-metric" data-thread-id=${voice.threadId}>
        <span class="voice-title">${voice.title || voice.threadId}</span>
        ${timeSpan ? html`<span class="voice-span">${timeSpan}</span>` : nothing}
        ${elapsed ? html`<span class="voice-elapsed">${elapsed}</span>` : nothing}
        ${idleNotice ? html`<span class="voice-idle">${idleNotice}</span>` : nothing}
        ${voice.doingText
          ? html`<span class="voice-doing">正在使用：${voice.doingText}</span>`
          : nothing}
        ${voice.failReason ? html`<span class="voice-fail">${voice.failReason}</span>` : nothing}
        ${usageText ? html`<span class="voice-usage">${usageText}</span>` : nothing}
      </div>
    `;
  }
}

declare global {
  interface HTMLElementTagNameMap {
    "metre-program-card": MetreProgramCard;
  }
}
