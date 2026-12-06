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
  @property({ attribute: false }) state: QuoteReplyState = null;

  static override styles = css`
    :host {
      display: block;
    }
    .pill {
      display: flex;
      align-items: baseline;
      gap: 8px;
      border: 1px solid var(--metre-line-strong);
      border-left: 3px solid var(--metre-accent);
      background: var(--metre-accent-soft);
      border-radius: 6px;
      padding: 6px 10px;
      font-size: 13px;
    }
    .author {
      font-weight: 600;
      color: var(--metre-accent);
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
      border: none;
      background: transparent;
      color: var(--metre-muted);
      cursor: pointer;
      padding: 0 2px;
      font-size: 13px;
      line-height: 1;
    }
  `;

  override render(): TemplateResult {
    const message = this.state;
    if (!message) {
      return html``;
    }
    return html`
      <div class="pill" role="note">
        ${message.authorLabel ? html`<span class="author">${message.authorLabel}</span>` : nothing}
        <span class="excerpt">${message.excerpt}</span>
        <button type="button" class="dismiss" aria-label="取消引用" @click=${() => this.handleDismiss()}>
          ✕
        </button>
      </div>
    `;
  }

  private handleDismiss(): void {
    this.dispatchEvent(new CustomEvent("quote-dismiss", { bubbles: true, composed: true }));
  }
}
