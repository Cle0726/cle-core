// Thin Lit view for the side-ask (旁问) result card (K8-3-FRONTEND-DESIGN.md
// §3.4 row 6 「旁问结果」). Purely a renderer over side-ask-store.ts: a caller
// owns the SideAskState (pending/answered/failed lifecycle, including the
// staleness guards in resolveSideAsk/failSideAsk) and feeds it in as a
// property; this component only displays the card for its current status
// and turns a dismiss click into a `side-ask-dismiss` event for the caller
// to apply `dismissSideAsk()`.

import { LitElement, css, html, type TemplateResult } from "lit";
import { property } from "lit/decorators.js";
import { customElement } from "lit/decorators.js";
import type { SideAskState } from "./side-ask-store.js";

const IDLE_STATE: SideAskState = Object.freeze({ status: "idle" });

@customElement("metre-side-ask-card")
export class MetreSideAskCard extends LitElement {
  @property({ attribute: false }) state: SideAskState = IDLE_STATE;

  static override styles = css`
    :host {
      display: block;
    }
    .card {
      display: flex;
      flex-direction: column;
      gap: 6px;
      position: relative;
      border: 1px solid var(--metre-line-strong);
      border-radius: 8px;
      background: var(--metre-surface);
      box-shadow: 0 4px 16px rgba(0, 0, 0, 0.16);
      padding: 10px 14px;
      padding-right: 28px;
      max-width: 420px;
      font-size: 13px;
    }
    .question {
      font-weight: 600;
      color: var(--metre-text);
    }
    .pending {
      color: var(--metre-muted);
    }
    .answer {
      color: var(--metre-text);
      white-space: pre-wrap;
    }
    .error {
      color: var(--metre-danger);
    }
    .dismiss {
      position: absolute;
      top: 6px;
      right: 8px;
      border: none;
      background: transparent;
      color: var(--metre-muted);
      cursor: pointer;
      padding: 0 2px;
      font-size: 13px;
      line-height: 1;
    }
  `;

  private handleEscape(event: KeyboardEvent): void {
    if (event.key !== "Escape" || event.defaultPrevented || event.isComposing || event.keyCode === 229) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    this.handleDismiss();
  }

  override render(): TemplateResult {
    if (this.state.status === "idle") {
      return html``;
    }
    return html`
      <div class="card" role="status">
        <button type="button" class="dismiss" aria-label="关闭旁问结果"
          @keydown=${this.handleEscape}
          @click=${() => this.handleDismiss()}
        >
          ✕
        </button>
        <div class="question">${this.state.question}</div>
        ${this.renderBody()}
      </div>
    `;
  }

  private renderBody(): TemplateResult {
    switch (this.state.status) {
      case "pending":
        return html`<div class="pending">思考中…</div>`;
      case "answered":
        return html`<div class="answer">${this.state.answer}</div>`;
      case "failed":
        return html`<div class="error">${this.state.errorMessage}</div>`;
      default:
        return html``;
    }
  }

  private handleDismiss(): void {
    this.dispatchEvent(new CustomEvent("side-ask-dismiss", { bubbles: true, composed: true }));
  }
}
