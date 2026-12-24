/**
 * K6-15 native ask-user card Lit component.
 *
 * Renders the question card declaratively from an `AskUserCardView` supplied
 * by `AskUserController`. No DOM observers, no window globals, no automatic
 * clicking, no injected stylesheets, no brand/header copy beyond the injected
 * card's own labels. Selecting an option only calls back to the host; the host
 * decides how (and whether) to send the answer through the composer.
 */

import { html, LitElement, nothing, type PropertyValues, type TemplateResult } from "lit";
import { property, state } from "lit/decorators.js";
import type { AskUserCardView } from "../ask-user-controller.ts";
import { findAskCardAnchor, placeAskCard, readAskCardViewport } from "../ask-user-position.ts";

export type AskUserCardHandlers = {
  onPick: (labels: string[], other?: string) => void;
  onLater: () => void;
};

// A propagated Escape outside every pane should dismiss only one live card,
// even if listener registration order differs from document order.
const handledOutsideEscapeEvents = new WeakSet<KeyboardEvent>();

export class AskUserCard extends LitElement {
  @property({ attribute: false }) view: AskUserCardView | null = null;
  @property({ attribute: false }) handlers: AskUserCardHandlers | null = null;
  @state() private picked = new Set<string>();
  @state() private other = "";

  private positionTimer: ReturnType<typeof setInterval> | null = null;
  private dismissedView: AskUserCardView | null = null;
  private readonly reposition = (): void => {
    const card = this.querySelector<HTMLElement>(".laolao-ask");
    if (!card) {
      return;
    }
    const anchor = findAskCardAnchor(this);
    placeAskCard(card, anchor?.getBoundingClientRect() ?? null, readAskCardViewport());
  };

  private dismiss(restoreFocus: boolean): void {
    const card = this.querySelector<HTMLElement>(".laolao-ask");
    if (!card || !this.view || !this.handlers || card.inert) {
      return;
    }
    const pane = this.closest("openclaw-chat-pane") as
      | (HTMLElement & { state?: { sessionKey?: string } })
      | null;
    const ownsFocus =
      restoreFocus &&
      pane?.state?.sessionKey === this.view.sessionKey &&
      card.contains(this.ownerDocument.activeElement);
    const composer = ownsFocus
      ? (pane.querySelector<HTMLTextAreaElement>(".agent-chat__composer-combobox textarea") ??
        pane.querySelector<HTMLTextAreaElement>(".agent-chat__input textarea"))
      : null;
    this.dismissedView = this.view;
    card.inert = true;
    this.handlers.onLater();
    if (composer?.getClientRects().length && !composer.disabled) {
      composer.focus({ preventScroll: true });
    }
  }

  private readonly handleKeyDown = (event: KeyboardEvent): void => {
    const card = this.querySelector<HTMLElement>(".laolao-ask");
    if (
      !card ||
      !this.view ||
      card.inert ||
      event.defaultPrevented ||
      event.isComposing ||
      event.metaKey ||
      event.ctrlKey ||
      event.altKey
    ) {
      return;
    }
    const escape = event.key === "Escape";
    const digit = /^[1-9]$/.test(event.key) && !event.repeat;
    if (!escape && !digit) {
      return;
    }
    const target = event.target instanceof Element ? event.target : null;
    // Typing a number in any editable field must never answer a question.
    if (digit && target?.closest("textarea, input, [contenteditable='true']")) {
      return;
    }
    const owned = target !== null && card.contains(target);
    const ownerPane = this.closest("openclaw-chat-pane") as
      | (HTMLElement & { state?: { sessionKey?: string } })
      | null;
    if (
      digit &&
      (!ownerPane ||
        ownerPane.state?.sessionKey !== this.view.sessionKey ||
        (!owned && target?.closest("openclaw-chat-pane") !== ownerPane))
    ) {
      return;
    }
    if (!owned) {
      if (target?.closest(".laolao-ask, textarea, input, [contenteditable='true']")) {
        return;
      }
      // Every split pane can own a card. Route an outside Escape to the
      // target's pane first, not whichever window listener registered first.
      const targetPane = target?.closest("openclaw-chat-pane");
      if (targetPane) {
        if (this.closest("openclaw-chat-pane") !== targetPane) {
          return;
        }
      } else {
        // Outside all panes, dismiss at most the last live native card.
        const liveCards = this.ownerDocument.querySelectorAll(
          "laolao-ask-card .laolao-ask:not([inert])",
        );
        if (handledOutsideEscapeEvents.has(event) || liveCards[liveCards.length - 1] !== card) {
          return;
        }
        handledOutsideEscapeEvents.add(event);
      }
    }
    if (digit) {
      const option =
        card.querySelectorAll<HTMLButtonElement>(".laolao-ask__option")[Number(event.key) - 1];
      if (!option || option.disabled) {
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      option.click();
      return;
    }
    if (owned) {
      event.preventDefault();
      // Window capture precedes the chat pane's document-level Escape handler.
      event.stopPropagation();
    }
    this.dismiss(owned);
  };

  override createRenderRoot() {
    return this;
  }

  override connectedCallback(): void {
    super.connectedCallback();
    // Same triggers as the legacy injection: viewport changes, any scroll, and a
    // slow poll for composer layout changes no event reports.
    window.addEventListener("resize", this.reposition, { passive: true });
    window.addEventListener("keydown", this.handleKeyDown, true);
    window.visualViewport?.addEventListener("resize", this.reposition, { passive: true });
    window.visualViewport?.addEventListener("scroll", this.reposition, { passive: true });
    document.addEventListener("scroll", this.reposition, { capture: true, passive: true });
  }

  override disconnectedCallback(): void {
    window.removeEventListener("resize", this.reposition);
    window.removeEventListener("keydown", this.handleKeyDown, true);
    window.visualViewport?.removeEventListener("resize", this.reposition);
    window.visualViewport?.removeEventListener("scroll", this.reposition);
    document.removeEventListener("scroll", this.reposition, { capture: true });
    this.stopPositionTimer();
    super.disconnectedCallback();
  }

  override willUpdate(changed: PropertyValues<this>): void {
    const previous = changed.get("view");
    if (
      changed.has("view") &&
      (previous?.record.id !== this.view?.record.id ||
        previous?.sessionKey !== this.view?.sessionKey)
    ) {
      // A replaced question owns its own picks and free text, including when
      // Lit reuses the same section between two views.
      this.picked = new Set<string>();
      this.other = "";
    }
  }

  override updated(): void {
    if (!this.view) {
      this.stopPositionTimer();
      return;
    }
    // Lit can reuse the same section if dismiss and a fresh show happen
    // before the next render. Only a genuinely new view may clear its inert
    // flag; never revive the dismissed view on an unrelated update.
    if (
      this.dismissedView &&
      (this.dismissedView.record.id !== this.view.record.id ||
        this.dismissedView.sessionKey !== this.view.sessionKey)
    ) {
      const card = this.querySelector<HTMLElement>(".laolao-ask");
      if (card) {
        card.inert = false;
      }
      this.dismissedView = null;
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
          <button class="laolao-ask__later" type="button" @click=${() => this.dismiss(true)}>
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
            @keydown=${(event: KeyboardEvent) => {
              if (
                event.key === "Enter" &&
                !event.isComposing &&
                !event.repeat &&
                this.other.trim()
              ) {
                event.preventDefault();
                event.stopPropagation();
                onPick(multi ? [...this.picked] : [], this.other);
              }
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
                  ${this.picked.size ? `发送选择（${this.picked.size}）` : "发送选择"}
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
