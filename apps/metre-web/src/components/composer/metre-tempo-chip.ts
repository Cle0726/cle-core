// Standalone Lit view for the "Andante ⌵" thinking-tempo chip (#839, K8-3
// composer): wraps the pure composer-tempo.ts state module into an
// independent, reusable custom element -- the view gap flagged on PR #325.
// Holds no gateway state itself: `tier` is a controlled property supplied
// by the caller, and this component only tracks its own open/closed popover
// state plus an uncommitted "pending" tier while the popover is open. Does
// not import from or modify composer-tempo.ts, metre-app.ts, main.ts or
// tokens.css.
//
// [kx9] 1:1 视觉还原 Lane C 补充（对照真机基线图 `metre-board-{day,night}.png`
// 底部控制条的节拍芯片槛，与 `laolao-metre-skin.css` 的
// `.pinkie-effort-trigger .pinkie-external-tier[data-metre-tempo]::before`
// 规则 `font: italic 500 13.5px/1.2 var(--metre-serif)`）：触发按钮从臃肿的
// 椭圆粗边框胶囊改为干净的无边框文字——`off` 档位显示纯文本「关闭」（全对比度
// 正文色，不斜体，呼应真机截图里比其它控制条文字更亮的「关闭」）；其余档位显示
// 斜体衬线「Andante · <档位>」（呼应上游同一条 CSS 规则的斜体衬线样式）。
// 100% 保留既有交互与单测契约：`.dot` 脈动指示、`aria-expanded`、popover 的
// `role="slider"` + 方向键/Home/End/Enter/Space/Escape 全套键盘操作、
// `metre-tempo-change` 事件、以及零硬编码十六进制色值（本文件的品牌卫生单测
// 断言样式表里不得出现任何 `#xxxxxx`，所以这里和原文件一样只用 CSS 变量）。

import { LitElement, css, html, nothing, type PropertyValues, type TemplateResult } from "lit";
import { customElement, property, query, state } from "lit/decorators.js";
import {
  TEMPO_PERIOD_MS,
  TEMPO_TIER_LABEL,
  TEMPO_TIER_ORDER,
  tempoValueText,
  type TempoTier,
} from "./composer-tempo.ts";

export type { TempoTier } from "./composer-tempo.ts";

/** Fired when the popover commits a new tier (Enter/Space), bubbles+composed. */
export class MetreTempoChangeEvent extends CustomEvent<{ tier: TempoTier }> {
  static readonly eventType = "metre-tempo-change";

  constructor(tier: TempoTier) {
    super(MetreTempoChangeEvent.eventType, {
      detail: { tier },
      bubbles: true,
      composed: true,
    });
  }
}

@customElement("metre-tempo-chip")
export class MetreTempoChip extends LitElement {
  @property({ type: String }) tier: TempoTier = "off";
  @property({ attribute: false }) allowed?: readonly TempoTier[];
  @property({ type: Boolean }) inherited = false;
  @property({ type: Boolean }) disabled = false;
  @property({ type: Boolean }) controlled = false;

  private get options(): readonly TempoTier[] {
    return this.allowed ?? TEMPO_TIER_ORDER;
  }

  @state() private open = false;
  @state() private pendingTier: TempoTier = "off";

  @query(".trigger") private triggerEl?: HTMLButtonElement;
  @query(".popover") private popoverEl?: HTMLElement;

  static override styles = css`
    :host {
      display: inline-block;
      font-family: var(--metre-sans);
      position: relative;
    }
    .trigger {
      display: inline-flex;
      align-items: center;
      gap: 10px;
      border: none;
      background: transparent;
      padding: 2px 4px;
      cursor: pointer;
      font-size: 13px;
      line-height: 1.6;
    }
    .trigger[aria-expanded="true"] .label {
      color: var(--metre-accent);
    }
    .label {
      color: var(--metre-muted);
    }
    .label.off {
      color: var(--metre-text);
      font-style: normal;
      font-family: var(--metre-sans);
    }
    .label.active {
      font-style: italic;
      font-weight: 500;
      font-family: var(--metre-serif);
    }
    .dot {
      width: 6px;
      height: 6px;
      border-radius: 50%;
      background: var(--metre-accent, currentColor);
      flex-shrink: 0;
    }
    .dot[data-pulse] {
      animation: metre-tempo-pulse var(--metre-tempo-period, 0ms) ease-in-out infinite;
    }
    @keyframes metre-tempo-pulse {
      0%,
      100% {
        opacity: 1;
        transform: scale(1);
      }
      50% {
        opacity: 0.35;
        transform: scale(0.7);
      }
    }
    :host([data-reduce-motion]) .dot[data-pulse] {
      animation: none;
      opacity: 1;
    }
    @media (prefers-reduced-motion: reduce) {
      .dot[data-pulse] {
        animation: none;
        opacity: 1;
      }
    }
    .popover {
      position: absolute;
      top: calc(100% + 4px);
      left: 0;
      z-index: 10;
      min-width: 160px;
      border: 1px solid var(--metre-line);
      border-radius: 8px;
      padding: 8px 10px;
      background: var(--metre-surface);
      color: var(--metre-text);
      outline: none;
    }
    .popover:focus-visible {
      border-color: var(--metre-accent);
    }
    .ticks {
      display: flex;
      align-items: center;
      gap: 4px;
      margin-bottom: 6px;
    }
    .tick {
      flex: 1;
      height: 4px;
      border-radius: 2px;
      background: var(--metre-line-strong);
    }
    .tick.active {
      background: var(--metre-accent);
    }
    .pending-label {
      margin: 0;
      font-size: 12px;
      color: var(--metre-muted);
      text-align: center;
    }
  `;

  protected override updated(changed: PropertyValues): void {
    if (changed.has("open") && this.open) {
      this.popoverEl?.focus();
    }
  }

  override render(): TemplateResult {
    const periodMs = TEMPO_PERIOD_MS[this.tier];
    const isOff = this.tier === "off";
    return html`
      <button
        type="button"
        class="trigger"
        aria-haspopup="true"
        aria-expanded=${this.open}
        ?disabled=${this.disabled || !this.options.length}
        aria-controls="metre-tempo-popover"
        style="--metre-tempo-period: ${periodMs}ms"
        @click=${this.onTriggerClick}
      >
        <span class="label ${isOff ? "off" : "active"}">
          ${this.inherited ? "默认" : isOff ? TEMPO_TIER_LABEL.off : `Andante · ${TEMPO_TIER_LABEL[this.tier]}`}
        </span>
        <span class="dot" ?data-pulse=${!isOff}></span>
      </button>
      ${this.open ? this.renderPopover() : nothing}
    `;
  }

  private renderPopover(): TemplateResult {
    const idx = this.options.indexOf(this.pendingTier);
    return html`
      <div
        id="metre-tempo-popover"
        class="popover"
        role="slider"
        tabindex="0"
        aria-orientation="horizontal"
        aria-valuemin="0"
        aria-valuemax=${this.options.length - 1}
        aria-valuenow=${idx}
        aria-valuetext=${tempoValueText(this.pendingTier)}
        @keydown=${this.onSliderKeydown}
      >
        <div class="ticks" aria-hidden="true">
          ${this.options.map(
            (tierOption, i) =>
              html`<span
                class="tick ${i === idx ? "active" : ""}"
                title=${TEMPO_TIER_LABEL[tierOption]}
              ></span>`,
          )}
        </div>
        <p class="pending-label" aria-hidden="true">${TEMPO_TIER_LABEL[this.pendingTier]}</p>
      </div>
    `;
  }

  private onTriggerClick(): void {
    if (this.open) {
      this.closePopover({ commit: false });
    } else {
      this.openPopover();
    }
  }

  private openPopover(): void {
    if (this.disabled || !this.options.length) {
      return;
    }
    this.pendingTier = this.options.includes(this.tier) ? this.tier : this.options[0]!;
    this.open = true;
  }

  private closePopover(options: { commit: boolean }): void {
    this.open = false;
    if (options.commit && !this.disabled && this.options.includes(this.pendingTier) &&
      (this.inherited || this.pendingTier !== this.tier)) {
      if (!this.controlled) {
        this.tier = this.pendingTier;
      }
      this.dispatchEvent(new MetreTempoChangeEvent(this.pendingTier));
    }
    this.triggerEl?.focus();
  }

  private onSliderKeydown(event: KeyboardEvent): void {
    switch (event.key) {
      case "ArrowLeft":
        event.preventDefault();
        this.pendingTier = this.options[Math.max(0, this.options.indexOf(this.pendingTier) - 1)] ?? this.tier;
        break;
      case "ArrowRight":
        event.preventDefault();
        this.pendingTier = this.options[Math.min(this.options.length - 1, this.options.indexOf(this.pendingTier) + 1)] ?? this.tier;
        break;
      case "Home":
        event.preventDefault();
        this.pendingTier = this.options[0] ?? this.tier;
        break;
      case "End":
        event.preventDefault();
        this.pendingTier = this.options.at(-1) ?? this.tier;
        break;
      case "Enter":
      case " ":
        event.preventDefault();
        this.closePopover({ commit: true });
        break;
      case "Escape":
        event.preventDefault();
        this.closePopover({ commit: false });
        break;
      default:
        break;
    }
  }
}

declare global {
  interface HTMLElementTagNameMap {
    "metre-tempo-chip": MetreTempoChip;
  }
  interface HTMLElementEventMap {
    "metre-tempo-change": MetreTempoChangeEvent;
  }
}
