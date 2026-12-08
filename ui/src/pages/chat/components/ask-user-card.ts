/**
 * K6-15 native ask-user card Lit component.
 *
 * Renders the question card declaratively from an `AskUserCardView` supplied
 * by `AskUserController`. No DOM observers, no window globals, no automatic
 * clicking, no injected stylesheets, no brand/header copy beyond the injected
 * card's own labels. Selecting an option only calls back to the host; the host
 * decides how (and whether) to send the answer through the composer.
 */

import { html, LitElement, nothing, type TemplateResult } from "lit";
import { property, state } from "lit/decorators.js";
import type { AskUserCardView } from "../ask-user-controller.ts";
import { findAskCardAnchor, placeAskCard, readAskCardViewport } from "../ask-user-position.ts";

export type AskUserCardHandlers = {
  onPick: (labels: string[], other?: string) => void;
  onLater: () => void;
};

export class AskUserCard extends LitElement {
  @property({ attribute: false }) view: AskUserCardView | null = null;
  @property({ attribute: false }) handlers: AskUserCardHandlers | null = null;
  @state() private picked = new Set<string>();
  @state() private other = "";

  private positionTimer: ReturnType<typeof setInterval> | null = null;
  private readonly reposition = (): void => {
    const card = this.querySelector<HTMLElement>(".laolao-ask");
    if (!card) {
      return;
    }
    const anchor = findAskCardAnchor(this);
    placeAskCard(card, anchor?.getBoundingClientRect() ?? null, readAskCardViewport());
  };

  override createRenderRoot() {
    return this;
  }

  override connectedCallback(): void {
    super.connectedCallback();
    // Same triggers as the legacy injection: viewport changes, any scroll, and a
    // slow poll for composer layout changes no event reports.
    window.addEventListener("resize", this.reposition, { passive: true });
    window.visualViewport?.addEventListener("resize", this.reposition, { passive: true });
    window.visualViewport?.addEventListener("scroll", this.reposition, { passive: true });
    document.addEventListener("scroll", this.reposition, { capture: true, passive: true });
  }

  override disconnectedCallback(): void {
    window.removeEventListener("resize", this.reposition);
    window.visualViewport?.removeEventListener("resize", this.reposition);
    window.visualViewport?.removeEventListener("scroll", this.reposition);
    document.removeEventListener("scroll", this.reposition, { capture: true });
    this.stopPositionTimer();
    super.disconnectedCallback();
  }

  override updated(): void {
    if (!this.view) {
      this.stopPositionTimer();
      return;
    }
    this.reposition();
    this.positionTimer ??= setInterval(this.reposition, 400);
  }

  private stopPositionTimer(): void {
    if (this.positionTimer !== null) {
      clearInterval(this.positionTimer);
      this.positionTimer = null;
    }
  }

  private renderCard(): TemplateResult | typeof nothing {
    const view = this.view;
    if (!view) {
      return nothing;
    }
    const { record, fromHistory, metre } = view;
    const handlers = this.handlers;
    const multi = record.multiSelect === true;
    const classes = ["laolao-ask", fromHistory ? "is-restored" : ""].filter(Boolean).join(" ");
    const who = metre ? "需要你的选择" : "碧琪想问你";

    const onPick = (labels: string[], other = ""): void => {
      handlers?.onPick(labels, other);
    };

    const togglePick = (label: string): void => {
      if (!multi) {
        onPick([label]);
        return;
      }
      const next = new Set(this.picked);
      if (next.has(label)) {
        next.delete(label);
      } else {
        next.add(label);
      }
      this.picked = next;
    };

    return html`
      <section class=${classes} role="dialog" aria-label=${metre ? "需要你的选择" : "碧琪的提问"}>
        <header class="laolao-ask__head">
          ${metre
            ? html`<span class="laolao-ask__who">${who}</span>`
            : html`
                <img class="laolao-ask__face" src="laolao-pinkie-status-asking.png" alt="" />
                <span class="laolao-ask__who">${who}</span>
              `}
          ${record.header ? html`<span class="laolao-ask__chip">${record.header}</span>` : nothing}
          <button class="laolao-ask__later" type="button" @click=${() => handlers?.onLater()}>
            稍后再说
          </button>
        </header>
        <p class="laolao-ask__question">${record.question}</p>
        <div class="laolao-ask__options">
          ${record.options.map(
            (option, index) => html`
              <button
                class="laolao-ask__option ${multi && this.picked.has(option.label)
                  ? "is-picked"
                  : ""}"
                type="button"
                style=${`--i:${index}`}
                aria-pressed=${multi ? String(this.picked.has(option.label)) : nothing}
                @click=${() => togglePick(option.label)}
              >
                <span class="laolao-ask__key">${index + 1}</span>
                <span class="laolao-ask__text">
                  <strong>${option.label}</strong>
                  ${option.description ? html`<small>${option.description}</small>` : nothing}
                </span>
              </button>
            `,
          )}
        </div>
        <div class="laolao-ask__other">
          <input
            class="laolao-ask__other-input"
            type="text"
            placeholder="其他：写下你的想法…"
            .value=${this.other}
            @input=${(event: Event) => {
              this.other = (event.target as HTMLInputElement).value;
            }}
          />
          ${multi
            ? nothing
            : html`
                <button
                  class="laolao-ask__other-send"
                  type="button"
                  ?disabled=${!this.other.trim()}
                  @click=${() => onPick([], this.other)}
                >
                  发送
                </button>
              `}
        </div>
        <footer class="laolao-ask__foot">
          <span class="laolao-ask__hint">
            ${multi
              ? "可以多选 · Esc 稍后再说"
              : `按 1–${record.options.length} 直接选 · Esc 稍后再说`}
          </span>
          ${multi
            ? html`
                <button
                  class="laolao-ask__confirm"
                  type="button"
                  ?disabled=${this.picked.size === 0 && !this.other.trim()}
                  @click=${() => onPick([...this.picked], this.other)}
                >
                  发送选择
                </button>
              `
            : nothing}
        </footer>
      </section>
    `;
  }

  override render() {
    return this.renderCard();
  }
}

if (!customElements.get("laolao-ask-card")) {
  customElements.define("laolao-ask-card", AskUserCard);
}
