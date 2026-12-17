// Thin Lit shell for a tool-call / command-output collapse card (K8-3).
//
// Pure presentation over tool-card-state.ts's view model: a header row
// (kind label, title, status mark) that toggles a collapsed/expanded body
// holding the (already truncated) stdout/stderr text. No third-party brand
// names, no `!important`, keyboard-operable (Enter/Space on the header,
// native <button> semantics give this for free), `aria-expanded` kept in
// sync with visible state. Collapsed by default and never auto-expands --
// expansion is always a user-initiated toggle. Zero dependency on
// `../panes/`, `../thread/`, `../../state/`, `../approval/`, `metre-app.ts`,
// or legacy Control UI, per this PR's directory-isolation rule.

import { LitElement, css, html, nothing, type PropertyValues, type TemplateResult } from "lit";
import { customElement, property, state } from "lit/decorators.js";
import {
  buildToolCardView,
  redactCardOutputForCopy,
  type ToolCardStatus,
  type ToolCardView,
} from "./tool-card-state.ts";

const STATUS_DOT_COLOR: Readonly<Record<ToolCardStatus, string>> = Object.freeze({
  running: "var(--metre-accent)",
  done: "var(--metre-success, var(--metre-accent))",
  failed: "var(--metre-danger, var(--metre-accent))",
  rejected: "var(--metre-muted)",
});

/** Carries only redacted output. Hosts taking over the copy should prevent the default write. */
export class MetreToolCardCopyEvent extends Event {
  static readonly type = "metre-tool-card-copy";
  constructor(readonly text: string) {
    super(MetreToolCardCopyEvent.type, { bubbles: true, composed: true, cancelable: true });
  }
}

@customElement("metre-tool-card")
export class MetreToolCard extends LitElement {
  /** Opaque event id, used to build the header's stable DOM id for aria-controls. */
  @property({ attribute: false }) override id = "";
  /** Raw envelope payload; the view model is derived from this, never stored pre-built. */
  @property({ attribute: false }) payload: unknown;

  @state() private expanded = false;
  @state() private copyResult = "";
  private copyAttempt = 0;

  protected override willUpdate(changed: PropertyValues<this>): void {
    if (changed.has("id") || changed.has("payload")) {
      this.clearCopyResult();
    }
  }

  override disconnectedCallback(): void {
    super.disconnectedCallback();
    this.clearCopyResult();
  }

  private clearCopyResult(): void {
    ++this.copyAttempt;
    this.copyResult = "";
  }

  static override styles = css`
    :host {
      display: block;
    }
    .card {
      border: 1px solid var(--metre-line, var(--metre-border));
      border-radius: 12px;
      background: var(--metre-card, var(--metre-surface));
      overflow: hidden;
      box-shadow: 0 1px 2px rgba(27, 26, 24, 0.04);
      transition: border-color var(--motion-fast, 120ms) ease;
    }
    .card:hover {
      border-color: var(--metre-line-strong, var(--metre-border));
    }
    .header {
      display: flex;
      align-items: center;
      gap: 8px;
      width: 100%;
      padding: 10px 14px;
      background: none;
      border: none;
      cursor: pointer;
      color: var(--metre-text);
      font: inherit;
      text-align: left;
      transition: background var(--motion-fast, 120ms) ease;
    }
    .header:hover {
      background: var(--metre-sidebar-hover);
    }
    .header:focus-visible {
      outline: 2px solid var(--metre-accent);
      outline-offset: -2px;
    }
    .dot {
      width: 8px;
      height: 8px;
      border-radius: 50%;
      flex: 0 0 auto;
    }
    .kind {
      padding: 2px 7px;
      border-radius: 999px;
      background: var(--metre-sidebar);
      color: var(--metre-muted);
      font-size: 11px;
      font-weight: 500;
      flex: 0 0 auto;
    }
    .title {
      flex: 1 1 auto;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
      font-size: 13px;
      font-weight: 500;
    }
    .status {
      font-size: 12px;
      color: var(--metre-muted);
      flex: 0 0 auto;
    }
    .chevron {
      flex: 0 0 auto;
      color: var(--metre-muted);
      transition: transform var(--motion-fast, 120ms) ease;
    }
    .chevron.open {
      transform: rotate(90deg);
    }
    .body {
      padding: 12px 14px;
      border-top: 1px solid var(--metre-line);
    }
    .body pre {
      margin: 0;
      padding: 10px 12px;
      font-family: var(--metre-mono);
      font-size: 12px;
      line-height: 1.55;
      white-space: pre-wrap;
      word-break: break-word;
      color: var(--metre-text);
      background: var(--metre-bg);
      border-radius: 8px;
      max-height: 320px;
      overflow: auto;
    }
    .truncated-note {
      margin-top: 4px;
      font-size: 12px;
      color: var(--metre-muted);
    }
    .copy {
      margin-top: 8px;
      padding: 3px 10px;
      border: 1px solid var(--metre-line);
      border-radius: 999px;
      background: var(--metre-card, var(--metre-surface));
      color: var(--metre-text);
      font: inherit;
      font-size: 12px;
      cursor: pointer;
      transition: border-color var(--motion-fast, 120ms) ease;
    }
    .copy-result {
      margin-inline-start: 6px;
      font-size: 12px;
      color: var(--metre-muted);
    }
    .copy:hover {
      border-color: var(--metre-accent);
    }
    .copy:focus-visible {
      outline: 2px solid var(--metre-accent);
      outline-offset: -2px;
    }
  `;

  private get view(): ToolCardView {
    return buildToolCardView(this.id, this.payload);
  }

  override render(): TemplateResult {
    const view = this.view;
    const headerId = `tool-card-header-${view.id}`;
    const bodyId = `tool-card-body-${view.id}`;
    return html`
      <div class="card">
        <button
          id=${headerId}
          class="header"
          type="button"
          aria-expanded=${this.expanded ? "true" : "false"}
          aria-controls=${this.expanded ? bodyId : nothing}
          @click=${this.toggle}
        >
          <span class="dot" style=${`background:${STATUS_DOT_COLOR[view.status]}`} aria-hidden="true"></span>
          <span class="kind">${view.kindLabel}</span>
          <span class="title">${view.title}</span>
          <span class="status">${view.statusLabel}</span>
          <span class="chevron ${this.expanded ? "open" : ""}" aria-hidden="true">›</span>
        </button>
        ${this.expanded ? this.renderBody(view, bodyId, headerId) : nothing}
      </div>
    `;
  }

  private renderBody(view: ToolCardView, bodyId: string, headerId: string): TemplateResult {
    return html`
      <div id=${bodyId} class="body" role="region" aria-labelledby=${headerId}>
        ${view.output.text.length > 0
          ? html`<pre>${view.output.text}</pre>`
          : html`<span class="truncated-note">无输出</span>`}
        ${view.output.truncated
          ? html`<div class="truncated-note">
              输出已截断（原始 ${view.output.originalLines} 行 / ${view.output.originalChars} 字符）
            </div>`
          : nothing}
        ${view.output.text.length > 0
          ? html`
              <button class="copy" type="button" @click=${() => this.copyOutput(view)}>复制输出</button>
              <span class="copy-result" role="status">${this.copyResult}</span>
            `
          : nothing}
      </div>
    `;
  }

  private toggle = (): void => {
    this.clearCopyResult();
    this.expanded = !this.expanded;
  };

  private async copyOutput(view: ToolCardView): Promise<void> {
    this.clearCopyResult();
    const attempt = this.copyAttempt;
    const redacted = redactCardOutputForCopy(view.output.text);
    if (!this.dispatchEvent(new MetreToolCardCopyEvent(redacted))) {
      return;
    }
    let result: string;
    try {
      await navigator.clipboard.writeText(redacted);
      result = "已复制";
    } catch {
      result = "复制失败";
    }
    if (attempt === this.copyAttempt) {
      this.copyResult = result;
    }
  }
}

declare global {
  interface HTMLElementTagNameMap {
    "metre-tool-card": MetreToolCard;
  }
}
