// Thin pinned-messages bar: pure presentation over pin-bar-store state.
// No gateway access, no global state, no third-party brand names.

import { LitElement, css, html, type TemplateResult } from "lit";
import { customElement, property } from "lit/decorators.js";
import type { PinnedItem } from "./pin-bar-store.ts";

@customElement("metre-pin-bar")
export class MetrePinBar extends LitElement {
  @property({ attribute: false }) items: readonly PinnedItem[] = [];
  @property({ attribute: false }) onJump: (turnId: string, sequence: number) => void = () => {};
  @property({ attribute: false }) onUnpin: (turnId: string, sequence: number) => void = () => {};

  static override styles = css`
    :host {
      display: block;
      background: var(--metre-sidebar);
      border: 1px solid var(--metre-line);
      border-radius: 10px;
      padding: 4px;
    }
    ul {
      list-style: none;
      margin: 0;
      padding: 0;
      display: flex;
      flex-direction: column;
      gap: 2px;
    }
    li {
      display: flex;
      align-items: center;
      gap: 6px;
    }
    .jump {
      flex: 1 1 auto;
      min-width: 0;
      display: block;
      border: 0;
      background: transparent;
      text-align: left;
      padding: 4px 8px;
      cursor: pointer;
      color: var(--metre-text);
      font-size: 13px;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
      border-radius: 999px;
    }
    .jump:hover {
      background: var(--metre-sidebar-hover);
    }
    .unpin {
      flex: 0 0 auto;
      border: 1px solid var(--metre-line);
      background: var(--metre-card);
      cursor: pointer;
      color: var(--metre-muted);
      font-size: 12px;
      padding: 4px 10px;
      border-radius: 999px;
    }
    .unpin:hover,
    .unpin:focus-visible {
      background: var(--metre-accent-soft);
      border-color: var(--metre-accent);
      color: var(--metre-accent);
    }
    .empty {
      color: var(--metre-muted);
      font-size: 13px;
      padding: 8px;
    }
  `;

  override render(): TemplateResult {
    if (this.items.length === 0) {
      return html`<p class="empty">还没有置顶消息</p>`;
    }
    return html`
      <ul>
        ${this.items.map((item) => this.renderItem(item))}
      </ul>
    `;
  }

  private renderItem(item: PinnedItem): TemplateResult {
    return html`
      <li>
        <button
          type="button"
          class="jump"
          title=${item.preview}
          @click=${() => this.onJump(item.turnId, item.sequence)}
        >
          ${item.preview}
        </button>
        <button
          type="button"
          class="unpin"
          aria-label="取消置顶"
          @click=${() => this.onUnpin(item.turnId, item.sequence)}
        >
          取消置顶
        </button>
      </li>
    `;
  }
}

declare global {
  interface HTMLElementTagNameMap {
    "metre-pin-bar": MetrePinBar;
  }
}
