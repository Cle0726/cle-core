// Thin Lit shell for a deep-thinking phase collapse block (K8-3).
//
// Pure presentation over thinking-state.ts's view model: a header row
// (status mark, elapsed duration, pin toggle) that toggles a
// collapsed/expanded body holding the (already truncated) reasoning
// summary text. No third-party brand names, no `!important`,
// keyboard-operable (Enter/Space on the header, native <button> semantics
// give this for free), `aria-expanded` kept in sync with visible state.
// Expanded by default while streaming, auto-collapses once the phase
// settles unless pinned or manually toggled open; renders nothing at all
// for an empty settled block. Zero dependency on `../thread/`,
// `../tool-cards/`, `../../state/`, `../approval/`, `metre-app.ts`, or
// legacy Control UI, per this PR's directory-isolation rule.

import { LitElement, css, html, nothing, type PropertyValues, type TemplateResult } from "lit";
import { customElement, property, state } from "lit/decorators.js";
import { buildThinkingBlockView, type ThinkingBlockView } from "./thinking-state.ts";

/** Dispatched when the block's pin toggle is used; carries the new pinned value. */
export class MetreThinkingPinEvent extends Event {
  static readonly type = "metre-thinking-pin";
  constructor(readonly pinned: boolean) {
    super(MetreThinkingPinEvent.type, { bubbles: true, composed: true });
  }
}

/** Module-level counter for the anonymous fallback id, so instances never collide. */
let anonBlockIdCounter = 0;

/** Increments the shared counter and returns the next anonymous fallback id. */
function nextAnonBlockId(): string {
  anonBlockIdCounter += 1;
  return `anon-${anonBlockIdCounter}`;
}

@customElement("metre-thinking-block")
export class MetreThinkingBlock extends LitElement {
  /** Opaque event id, used to build the header's stable DOM id for aria-controls. Attribute is `block-id` (not `id`) so this never shadows the native `HTMLElement.id`. */
  @property({ attribute: "block-id" }) blockId = "";
  /** Raw envelope payload; the view model is derived from this, never stored pre-built. */
  @property({ attribute: false }) payload: unknown;
  /** Caller-supplied pinned state; a manual toggle always overrides this until payload id changes. */
  @property({ attribute: false }) pinned = false;
  /** Render a static indicator instead of an animated one. */
  @property({ attribute: false }) reducedMotion = false;

  @state() private manualOverride: boolean | null = null;

  /** Stable per-instance fallback used only while `blockId` is unset, so multiple unnamed instances never collide. */
  private readonly fallbackBlockId = nextAnonBlockId();

  static override styles = css`
    :host {
      display: block;
    }
    .block {
      border: 1px solid var(--metre-border);
      border-radius: 8px;
      background: var(--metre-surface);
      overflow: hidden;
    }
    .header-row {
      position: relative;
      display: flex;
      align-items: center;
      gap: 8px;
      padding: 8px 12px;
    }
    .header {
      display: flex;
      align-items: center;
      gap: 8px;
      flex: 1 1 auto;
      padding: 0;
      background: none;
      border: none;
      cursor: pointer;
      color: var(--metre-text);
      font: inherit;
      text-align: left;
    }
    /* Keep the full row (including the chevron) clickable behind the sibling pin. */
    .header::after {
      content: "";
      position: absolute;
      inset: 0;
    }
    .header:focus-visible {
      outline: none;
    }
    .header:focus-visible::after {
      outline: 2px solid var(--metre-accent, currentColor);
      outline-offset: -2px;
    }
    .indicator {
      width: 8px;
      height: 8px;
      border-radius: 50%;
      flex: 0 0 auto;
      background: var(--metre-accent);
      animation: metre-thinking-pulse 1.2s ease-in-out infinite;
    }
    .indicator.static {
      animation: none;
    }
    @media (prefers-reduced-motion: reduce) {
      .indicator {
        animation: none;
      }
    }
    @keyframes metre-thinking-pulse {
      0%,
      100% {
        opacity: 1;
      }
      50% {
        opacity: 0.35;
      }
    }
    .status {
      font-size: 12px;
      color: var(--metre-muted);
      flex: 0 0 auto;
    }
    .duration {
      font-size: 12px;
      color: var(--metre-muted);
      flex: 0 0 auto;
    }
    .pin {
      position: relative;
      flex: 0 0 auto;
      padding: 2px 6px;
      border: 1px solid var(--metre-border);
      border-radius: 4px;
      background: none;
      color: var(--metre-text);
      font: inherit;
      font-size: 12px;
      cursor: pointer;
    }
    .pin:focus-visible {
      outline: 2px solid var(--metre-accent, currentColor);
      outline-offset: -2px;
    }
    .pin.active {
      border-color: var(--metre-accent);
      color: var(--metre-accent);
    }
    .chevron {
      flex: 0 0 auto;
      pointer-events: none;
      transition: transform var(--motion-fast, 120ms) ease;
    }
    .chevron.open {
      transform: rotate(90deg);
    }
    .body {
      padding: 0 12px 12px;
    }
    .body p {
      margin: 0;
      font-size: 13px;
      line-height: 1.5;
      white-space: pre-wrap;
      word-break: break-word;
      color: var(--metre-text);
      max-height: 320px;
      overflow: auto;
    }
    .truncated-note {
      margin-top: 4px;
      font-size: 12px;
      color: var(--metre-muted);
    }
  `;

  protected override willUpdate(changed: PropertyValues<this>): void {
    if (changed.has("blockId") && changed.get("blockId") !== this.blockId) {
      this.manualOverride = null;
    }
  }

  private get view(): ThinkingBlockView {
    const resolvedId = this.blockId !== "" ? this.blockId : this.fallbackBlockId;
    return buildThinkingBlockView(resolvedId, this.payload, {
      pinned: this.pinned,
      manualOverride: this.manualOverride,
      reducedMotion: this.reducedMotion,
    });
  }

  override render(): TemplateResult | typeof nothing {
    const view = this.view;
    if (view.hidden) {
      return nothing;
    }
    const headerId = `thinking-header-${view.id}`;
    const bodyId = `thinking-body-${view.id}`;
    return html`
      <div class="block">
        <div class="header-row">
          <button
            id=${headerId}
            class="header"
            type="button"
            aria-expanded=${view.expanded ? "true" : "false"}
            aria-controls=${bodyId}
            @click=${this.toggleExpanded}
          >
            <span class="indicator ${view.reducedMotionStatic ? "static" : ""}" aria-hidden="true"></span>
            <span class="status">${view.statusLabel}</span>
            ${view.durationLabel ? html`<span class="duration">${view.durationLabel}</span>` : nothing}
          </button>
          <button
            class="pin ${view.pinned ? "active" : ""}"
            type="button"
            aria-pressed=${view.pinned ? "true" : "false"}
            @click=${this.togglePin}
          >钉住</button>
          <span class="chevron ${view.expanded ? "open" : ""}" aria-hidden="true">›</span>
        </div>
        ${view.expanded ? this.renderBody(view, bodyId, headerId) : nothing}
      </div>
    `;
  }

  private renderBody(view: ThinkingBlockView, bodyId: string, headerId: string): TemplateResult {
    return html`
      <div id=${bodyId} class="body" role="region" aria-labelledby=${headerId}>
        <p>${view.summary.text}</p>
        ${view.summary.truncated
          ? html`<div class="truncated-note">摘要已截断（原始 ${view.summary.originalChars} 字符）</div>`
          : nothing}
      </div>
    `;
  }

  private toggleExpanded = (): void => {
    this.manualOverride = !this.view.expanded;
  };

  private togglePin = (event: Event): void => {
    event.stopPropagation();
    this.dispatchEvent(new MetreThinkingPinEvent(!this.pinned));
  };
}

declare global {
  interface HTMLElementTagNameMap {
    "metre-thinking-block": MetreThinkingBlock;
  }
}
