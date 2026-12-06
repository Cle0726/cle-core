// Standalone Lit view for the "Andante ∨" thinking-tempo chip (#839, K8-3
// composer): wraps the pure composer-tempo.ts state module into an
// independent, reusable custom element -- the view gap flagged on PR #325.
// Holds no gateway state itself: `tier` is a controlled property supplied
// by the caller, and this component only tracks its own open/closed popover
// state plus an uncommitted "pending" tier while the popover is open. Does
// not import from or modify composer-tempo.ts, metre-app.ts, main.ts or
// tokens.css.

import { LitElement, css, html, nothing, type PropertyValues, type TemplateResult } from "lit";
import { customElement, property, query, state } from "lit/decorators.js";
import {
  TEMPO_PERIOD_MS,
  TEMPO_TIER_LABEL,
  TEMPO_TIER_ORDER,
  stepTempoTier,
  tempoTierAtEdge,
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
      gap: 6px;
      border: 1px solid var(--metre-line-strong);
      background: var(--metre-surface);
      border-radius: 999px;
      padding: 2px 10px;
      cursor: pointer;
      color: var(--metre-text);
      font-size: 12px;
      line-height: 1.6;
    }
    .trigger[aria-expanded="true"] {
      border-color: var(--metre-accent);
      color: var(--metre-accent);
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
    return html`
      <button
        type="button"
        class="trigger"
        aria-haspopup="true"
        aria-expanded=${this.open}
        aria-controls="metre-tempo-popover"
        style="--metre-tempo-period: ${periodMs}ms"
        @click=${this.onTriggerClick}
      >
        <span class="name">Andante ∨</span>
        <span class="label">${TEMPO_TIER_LABEL[this.tier]}</span>
        <span class="dot" ?data-pulse=${this.tier !== "off"}></span>
      </button>
      ${this.open ? this.renderPopover() : nothing}
    `;
  }

  private renderPopover(): TemplateResult {
    const idx = TEMPO_TIER_ORDER.indexOf(this.pendingTier);
    return html`
      <div
        id="metre-tempo-popover"
        class="popover"
        role="slider"
        tabindex="0"
        aria-orientation="horizontal"
        aria-valuemin="0"
        aria-valuemax=${TEMPO_TIER_ORDER.length - 1}
        aria-valuenow=${idx}
        aria-valuetext=${tempoValueText(this.pendingTier)}
        @keydown=${this.onSliderKeydown}
      >
        <div class="ticks" aria-hidden="true">
          ${TEMPO_TIER_ORDER.map(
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
    this.pendingTier = this.tier;
    this.open = true;
  }

  private closePopover(options: { commit: boolean }): void {
    this.open = false;
    if (options.commit && this.pendingTier !== this.tier) {
      this.tier = this.pendingTier;
      this.dispatchEvent(new MetreTempoChangeEvent(this.pendingTier));
    }
    this.triggerEl?.focus();
  }

  private onSliderKeydown(event: KeyboardEvent): void {
    switch (event.key) {
      case "ArrowLeft":
        event.preventDefault();
        this.pendingTier = stepTempoTier(this.pendingTier, "prev");
        break;
      case "ArrowRight":
        event.preventDefault();
        this.pendingTier = stepTempoTier(this.pendingTier, "next");
        break;
      case "Home":
        event.preventDefault();
        this.pendingTier = tempoTierAtEdge("home");
        break;
      case "End":
        event.preventDefault();
        this.pendingTier = tempoTierAtEdge("end");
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
