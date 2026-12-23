// Thin Lit view for the quoted-reply pill (K8-3-FRONTEND-DESIGN.md §3.4
// row 6 「引用回复 pill」). Purely a renderer over quote-reply-store.ts: a
// caller owns the QuoteReplyState and feeds it in as a property; this
// component only displays the pill (or nothing, when there is no quoted
// message) and turns a dismiss click into a `quote-dismiss` event for the
// caller to apply `clearQuotedReply()` / `consumeQuotedReplyForSubmit()`.

import { LitElement, css, html, nothing, type TemplateResult } from "lit";
import { customElement, property } from "lit/decorators.js";
import type { QuoteReplyState } from "./quote-reply-store.js";

@customElement("metre-quote-reply-pill")
export class MetreQuoteReplyPill extends LitElement {
  @property({ type: Boolean }) disabled = false;
  @property({ attribute: false }) state: QuoteReplyState = null;

  static override styles = css`
    :host {
      display: block;
      font-family: var(--metre-sans);
    }
    .pill {
      display: flex;
      align-items: baseline;
      gap: 8px;
      box-sizing: border-box;
      border: 0;
      border-left: 2px solid var(--metre-accent);
      background: var(--metre-accent-soft);
      color: var(--metre-text);
      border-radius: 0 6px 6px 0;
      padding: 6px 10px;
      font-size: 13px;
    }
    .author {
      font-weight: 600;
      color: var(--metre-accent);
      background: var(--metre-accent-soft);
      border-radius: 4px;
      padding: 1px 6px;
      flex-shrink: 0;
    }
    .excerpt {
      flex: 1;
      min-width: 0;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
      color: var(--metre-text);
    }
    .dismiss {
      border: 1px solid transparent;
      background: transparent;
      color: var(--metre-muted);
      border-radius: 999px;
      cursor: pointer;
      padding: 0 6px;
      font: inherit;
      font-size: 13px;
      line-height: 1.4;
      transition:
        color var(--motion-fast, 160ms) ease,
        background-color var(--motion-fast, 160ms) ease;
    }
    .dismiss:hover {
      background: var(--metre-accent-soft);
      border-color: var(--metre-accent);
      color: var(--metre-accent);
    }
    .dismiss:focus-visible {
      outline: 2px solid var(--metre-accent);
      outline-offset: 2px;
    }
  `;

  private handleEscape(event: KeyboardEvent): void {
    if (this.disabled || event.key !== "Escape" || event.defaultPrevented || event.isComposing || event.keyCode === 229) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    this.handleDismiss();
  }

  override render(): TemplateResult {
    const message = this.state;
    if (!message) {
      return html``;
    }
    return html`
      <div class="pill" role="note">
        ${message.authorLabel ? html`<span class="author">${message.authorLabel}</span>` : nothing}
        <span class="excerpt">${message.excerpt}</span>
        <button type="button" class="dismiss" aria-label="取消引用"
          ?disabled=${this.disabled}
          @keydown=${this.handleEscape}
          @click=${() => this.handleDismiss()}
        >
          ✕
        </button>
      </div>
    `;
  }

  private handleDismiss(): void {
    this.dispatchEvent(new CustomEvent("quote-dismiss", { bubbles: true, composed: true }));
  }
}
