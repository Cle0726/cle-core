// Standalone Lit view for a quiet, restrained telemetry status bar (K8-3
// telemetry slice): wraps the pure context/latency/usage calculation
// modules into an independent, reusable custom element -- the view gap for
// <metre-telemetry-bar>. Holds no measurement or polling state itself:
// `context`, `latency` and `usage` are controlled properties the caller
// refreshes on its own cadence; this component only renders what it is
// given and reuses the existing formatting/threshold functions rather than
// reimplementing them. Does not import from or modify context.ts,
// latency.ts, usage.ts, metre-app.ts, main.ts or tokens.css.

import { LitElement, css, html, nothing, type TemplateResult } from "lit";
import { customElement, property } from "lit/decorators.js";
import {
  contextCompactionHint,
  contextUsedPercent,
  contextWatermark,
  type ContextCapacity,
  type ContextWatermark,
} from "./context.ts";
import { formatLatencyMs, type LatencySummary } from "./latency.ts";
import { cacheHitRatePercent, formatCostUsd, formatTokenCount, type UsageTotals } from "./usage.ts";

/** Fired when the compaction trigger is clicked (only shown at the "high" watermark). No payload. */
export class MetreTelemetryCompactEvent extends CustomEvent<undefined> {
  static readonly eventType = "metre-telemetry-compact";

  constructor() {
    super(MetreTelemetryCompactEvent.eventType, { bubbles: true, composed: true });
  }
}

/** Fired when the usage region is activated (click or Enter/Space). No payload. */
export class MetreTelemetryOpenUsageEvent extends CustomEvent<undefined> {
  static readonly eventType = "metre-telemetry-open-usage";

  constructor() {
    super(MetreTelemetryOpenUsageEvent.eventType, { bubbles: true, composed: true });
  }
}

const WATERMARK_LABEL: Record<ContextWatermark, string> = {
  low: "上下文正常",
  mid: "上下文接近上限",
  high: "建议整理上下文",
};

@customElement("metre-telemetry-bar")
export class MetreTelemetryBar extends LitElement {
  @property({ attribute: false }) context: ContextCapacity | null = null;
  @property({ attribute: false }) latency: LatencySummary | null = null;
  @property({ attribute: false }) usage: UsageTotals | null = null;
  @property({ type: Boolean }) compact = false;

  static override styles = css`
    :host {
      display: block;
      font-family: var(--metre-sans, system-ui, sans-serif);
      font-size: 12px;
      color: var(--metre-muted, #6b7280);
    }
    .bar {
      display: flex;
      align-items: center;
      gap: 12px;
      padding: 4px 10px;
      border-top: 1px solid var(--metre-line);
      background: var(--metre-sidebar);
      flex-wrap: wrap;
    }
    :host([compact]) .bar,
    .bar.compact {
      gap: 8px;
      padding: 2px 8px;
      font-size: 11px;
    }
    .segment {
      display: inline-flex;
      align-items: center;
      gap: 4px;
      white-space: nowrap;
    }
    .dot {
      width: 6px;
      height: 6px;
      border-radius: 50%;
      flex-shrink: 0;
      background: var(--metre-muted, #6b7280);
    }
    .dot.watermark-mid {
      background: var(--metre-warning, #c77d1d);
    }
    .dot.watermark-high {
      background: var(--metre-danger, #d14343);
    }
    .segment.watermark-mid {
      color: var(--metre-warning, #c77d1d);
    }
    .segment.watermark-high {
      color: var(--metre-danger, #d14343);
    }
    .compact-trigger {
      border: 1px solid var(--metre-danger, #d14343);
      background: transparent;
      color: var(--metre-danger, #d14343);
      border-radius: 999px;
      padding: 1px 8px;
      font-size: 11px;
      cursor: pointer;
      line-height: 1.6;
    }
    .compact-trigger:focus-visible {
      outline: 2px solid var(--metre-accent, #3b6ef0);
      outline-offset: 2px;
    }
    .usage-button {
      display: inline-flex;
      align-items: center;
      gap: 4px;
      border: none;
      background: transparent;
      color: inherit;
      font: inherit;
      cursor: pointer;
      padding: 0;
    }
    .usage-button:focus-visible {
      outline: 2px solid var(--metre-accent, #3b6ef0);
      outline-offset: 2px;
      border-radius: 4px;
    }
    .spacer {
      flex: 1;
    }
    @media (prefers-reduced-motion: reduce) {
      * {
        transition: none;
        animation: none;
      }
    }
  `;

  override render(): TemplateResult | typeof nothing {
    const hasAnyData = this.context != null || this.latency != null || this.usage != null;
    if (!hasAnyData) {
      return nothing;
    }
    return html`
      <div class="bar ${this.compact ? "compact" : ""}">
        ${this.renderContextSegment()}
        ${this.renderLatencySegment()}
        <span class="spacer"></span>
        ${this.renderUsageSegment()}
      </div>
    `;
  }

  private renderContextSegment(): TemplateResult | typeof nothing {
    const capacity = this.context;
    if (!capacity) {
      return nothing;
    }
    const watermark = contextWatermark(capacity);
    const percent = contextUsedPercent(capacity);
    const hint = contextCompactionHint(capacity);
    return html`
      <span
        class="segment watermark-${watermark}"
        role="status"
        aria-label=${WATERMARK_LABEL[watermark]}
        title=${hint || WATERMARK_LABEL[watermark]}
      >
        <span class="dot watermark-${watermark}" aria-hidden="true"></span>
        ${this.compact ? `${percent}%` : `上下文 ${percent}%${capacity.approximate ? " (约)" : ""}`}
      </span>
      ${watermark === "high"
        ? html`<button
            type="button"
            class="compact-trigger"
            @click=${this.onCompactClick}
          >
            整理上下文
          </button>`
        : nothing}
    `;
  }

  private renderLatencySegment(): TemplateResult | typeof nothing {
    const summary = this.latency;
    if (!summary || summary.sampleCount === 0) {
      return nothing;
    }
    const total = formatLatencyMs(summary.avgTotalMs);
    const firstToken = formatLatencyMs(summary.avgFirstTokenMs);
    if (this.compact) {
      return html`<span class="segment">${total}</span>`;
    }
    return html`
      <span class="segment" title="平均首字 ${firstToken} · 平均总耗时 ${total}">
        首字 ${firstToken} · 总计 ${total}
      </span>
    `;
  }

  private renderUsageSegment(): TemplateResult | typeof nothing {
    const totals = this.usage;
    if (!totals) {
      return nothing;
    }
    const totalTokens = totals.input + totals.output;
    if (totalTokens <= 0 && totals.costUsd == null) {
      return nothing;
    }
    const tokenLabel = formatTokenCount(totalTokens);
    const costLabel = formatCostUsd(totals.costUsd);
    const hitRate = cacheHitRatePercent(totals.cacheRead, totals.input);
    return html`
      <button
        type="button"
        class="usage-button segment"
        aria-label="查看用量详情"
        title=${hitRate != null ? `缓存命中率 ${hitRate}%` : "用量详情"}
        @click=${this.onUsageClick}
      >
        ${this.compact ? tokenLabel : `${tokenLabel} tokens · ${costLabel}`}
      </button>
    `;
  }

  private onCompactClick(): void {
    if (!this.context || contextWatermark(this.context) !== "high") {
      return;
    }
    this.dispatchEvent(new MetreTelemetryCompactEvent());
  }

  private onUsageClick(): void {
    this.dispatchEvent(new MetreTelemetryOpenUsageEvent());
  }
}

declare global {
  interface HTMLElementTagNameMap {
    "metre-telemetry-bar": MetreTelemetryBar;
  }
  interface HTMLElementEventMap {
    "metre-telemetry-compact": MetreTelemetryCompactEvent;
    "metre-telemetry-open-usage": MetreTelemetryOpenUsageEvent;
  }
}
