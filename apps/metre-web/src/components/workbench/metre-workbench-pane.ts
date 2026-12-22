// Thin Lit view for the workbench side panel (K8-3 layer-4 shell,
// K8-3-FRONTEND-DESIGN.md components/workbench/): renders the open-tabs bar
// (file/terminal tabs with dirty indicators and per-tab close) plus a
// content slot for whatever the active tab actually renders, or an empty
// state panel when no tabs are open. All tab bookkeeping (open/close/
// activate/LRU eviction) lives in the sibling pure module
// (`workbench-tabs-store.ts`); this component only renders that model and
// forwards every user intent as a `CustomEvent` -- it never writes host
// state directly.
//
// Scope note: this file and its test are the full extent of this PR. It is
// intentionally not wired into `metre-app.ts`, `main.ts`, or any other
// K8-3 surface -- that integration lands with later K8-3 work.

import { LitElement, css, html, nothing, type PropertyValues, type TemplateResult } from "lit";
import { customElement, property } from "lit/decorators.js";
import { repeat } from "lit/directives/repeat.js";
import { deepActiveElement } from "../../a11y/keyboard-guard.js";
import type { WorkbenchTab } from "./workbench-tabs-store.js";

export interface WorkbenchTabSelectEventDetail {
  readonly tabId: string;
}

export interface WorkbenchTabCloseEventDetail {
  readonly tabId: string;
}

@customElement("metre-workbench-pane")
export class MetreWorkbenchPane extends LitElement {
  /** Open tabs to render in the tab bar; empty shows the empty-state panel. */
  @property({ attribute: false }) tabs: readonly WorkbenchTab[] = [];

  /** Id of the currently active tab, or null when none is active. */
  @property({ attribute: "active-tab-id" }) activeTabId: string | null = null;

  static override styles = css`
    :host {
      display: flex;
      flex-direction: column;
      min-height: 0;
      height: 100%;
      background: var(--metre-surface);
      color: var(--metre-text);
      font-family: var(--metre-sans);
    }
    .tab-bar {
      display: flex;
      align-items: stretch;
      gap: 4px;
      flex-shrink: 0;
      border-bottom: 1px solid var(--metre-line);
      background: var(--metre-sidebar);
      padding: 4px 6px;
      overflow-x: auto;
    }
    .tab {
      display: flex;
      align-items: center;
      gap: 6px;
      border: 1px solid transparent;
      border-radius: 999px;
      background: transparent;
      color: var(--metre-muted);
      padding: 4px 6px 4px 12px;
      cursor: pointer;
      font-size: 0.85em;
      white-space: nowrap;
      max-width: 220px;
    }
    .tab[aria-selected="true"] {
      color: var(--metre-accent);
      background: var(--metre-accent-soft);
      border-color: var(--metre-accent);
    }
    .tab:hover {
      color: var(--metre-text);
    }
    .tab:focus-visible {
      outline: 2px solid var(--metre-accent);
      outline-offset: -2px;
    }
    .tab-label {
      overflow: hidden;
      text-overflow: ellipsis;
      flex: 1 1 auto;
    }
    .dirty-dot {
      width: 6px;
      height: 6px;
      border-radius: 50%;
      background: var(--metre-accent);
      flex-shrink: 0;
    }
    .tab-close {
      border: none;
      background: transparent;
      color: inherit;
      cursor: pointer;
      padding: 2px 4px;
      border-radius: 4px;
      line-height: 1;
      flex-shrink: 0;
    }
    .tab-close:hover {
      background: var(--metre-line);
      color: var(--metre-text);
    }
    .back-to-chat {
      margin-left: auto;
      flex-shrink: 0;
      border: none;
      border-left: 1px solid var(--metre-line);
      background: transparent;
      color: var(--metre-muted);
      cursor: pointer;
      padding: 6px 12px;
      font-size: 0.85em;
    }
    .back-to-chat:hover {
      color: var(--metre-text);
      background: var(--metre-line);
    }
    .back-to-chat:focus-visible {
      outline: 2px solid var(--metre-accent);
      outline-offset: -2px;
    }
    .content {
      flex: 1 1 auto;
      min-height: 0;
      overflow: auto;
    }
    .empty-state {
      flex: 1 1 auto;
      display: flex;
      flex-direction: column;
      gap: 8px;
      align-items: center;
      justify-content: center;
      min-height: 0;
      color: var(--metre-muted);
      font-size: 0.9em;
      text-align: center;
      padding: 24px;
    }
    .empty-state .back-to-chat {
      margin-left: 0;
      border: 1px solid var(--metre-line);
      border-radius: 4px;
    }
  `;

  protected override update(changed: PropertyValues<this>): void {
    const focused = changed.has("tabs") ? this.shadowRoot?.activeElement : null;
    const wasInTab = focused?.closest(".tab");
    super.update(changed);
    if (!wasInTab || !focused || focused.isConnected || !this.isConnected) {
      return;
    }
    const doc = this.ownerDocument;
    const active = deepActiveElement(doc);
    if (active && active !== doc.body && active !== doc.documentElement) {
      return;
    }
    // Focus a navigation target, never another close button.
    const target = this.renderRoot.querySelector<HTMLElement>('.tab[aria-selected="true"]')
      ?? this.renderRoot.querySelector<HTMLElement>(".tab, .back-to-chat");
    target?.focus({ preventScroll: true });
  }

  private dispatchTabSelect(tabId: string): void {
    if (!this.tabs.some((tab) => tab.id === tabId)) {
      return;
    }
    this.dispatchEvent(
      new CustomEvent<WorkbenchTabSelectEventDetail>("workbench-tab-select", {
        detail: { tabId },
        bubbles: true,
        composed: true,
      }),
    );
  }

  private dispatchTabClose(tabId: string, event: Event): void {
    event.stopPropagation();
    if (!this.tabs.some((tab) => tab.id === tabId)) {
      return;
    }
    this.dispatchEvent(
      new CustomEvent<WorkbenchTabCloseEventDetail>("workbench-tab-close", {
        detail: { tabId },
        bubbles: true,
        composed: true,
      }),
    );
  }

  private dispatchWorkbenchClose(): void {
    this.dispatchEvent(new CustomEvent<void>("workbench-close", { bubbles: true, composed: true }));
  }

  private handleTabKeydown(event: KeyboardEvent, tabId: string): void {
    // The nested close button owns its native keyboard activation.
    if (event.target !== event.currentTarget) {
      return;
    }
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      // A pending reorder can put a different tab at the rendered index.
      this.dispatchTabSelect(tabId);
      return;
    }
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") {
      return;
    }
    const buttons = Array.from(this.renderRoot.querySelectorAll<HTMLElement>(".tab"));
    const index = buttons.findIndex((button) => button === event.currentTarget);
    if (index < 0) {
      return;
    }
    event.preventDefault();
    const delta = event.key === "ArrowRight" ? 1 : -1;
    const nextIndex = (index + delta + buttons.length) % buttons.length;
    buttons[nextIndex]?.focus();
  }

  private renderTabBar(): TemplateResult | typeof nothing {
    if (this.tabs.length === 0) {
      return nothing;
    }
    return html`
      <div class="tab-bar" role="tablist" aria-label="工作台标签栏">
        ${repeat(this.tabs, (tab) => tab.id, (tab) => {
          const selected = tab.id === this.activeTabId;
          return html`
            <div
              class="tab"
              role="tab"
              aria-selected=${selected}
              aria-controls=${selected ? "workbench-active-panel" : nothing}
              tabindex=${selected ? 0 : -1}
              title=${tab.label}
              @click=${() => this.dispatchTabSelect(tab.id)}
              @keydown=${(event: KeyboardEvent) => this.handleTabKeydown(event, tab.id)}
            >
              <span class="tab-label" id=${selected ? "workbench-active-label" : nothing}>${tab.label}</span>
              ${tab.dirty ? html`<span class="dirty-dot" aria-label="未保存"></span>` : nothing}
              <button
                type="button"
                class="tab-close"
                aria-label="关闭${tab.label}"
                @click=${(event: Event) => this.dispatchTabClose(tab.id, event)}
              >
                &times;
              </button>
            </div>
          `;
        })}
        ${this.renderBackToChat()}
      </div>
    `;
  }

  private renderBackToChat(): TemplateResult {
    return html`
      <button
        type="button"
        class="back-to-chat"
        aria-label="返回对话"
        @click=${this.dispatchWorkbenchClose}
      >
        返回对话
      </button>
    `;
  }

  private renderBody(): TemplateResult {
    if (this.tabs.length === 0) {
      return html`
        <div class="empty-state">
          <span>尚未打开任何文件或终端</span>
          ${this.renderBackToChat()}
        </div>
      `;
    }
    const hasActive = this.tabs.some((tab) => tab.id === this.activeTabId);
    return html`
      <div
        class="content"
        id=${hasActive ? "workbench-active-panel" : nothing}
        role=${hasActive ? "tabpanel" : nothing}
        aria-labelledby=${hasActive ? "workbench-active-label" : nothing}
      ><slot></slot></div>
    `;
  }

  override render(): TemplateResult {
    return html`
      <div class="board metre-board" data-testid="metre-board">${this.renderTabBar()}${this.renderBody()}</div>
    `;
  }
}

declare global {
  interface HTMLElementTagNameMap {
    "metre-workbench-pane": MetreWorkbenchPane;
  }
}
