// 轻量页内提示条（toast/snackbar）的纯展示 Lit 视图：消费 toast-queue-store 产出的状态，
// 不持有任何定时器或宿主回调——到期判定、暂停/恢复均由调用方（寄宿该组件的上层）
// 在收到真实时间戳后驱动本模块之外的纯函数（见 toast-queue-store.ts）。
//
// 设计契约：
//  - 零品牌词、零 !important、零 MutationObserver。
//  - 鼠标悬停或键盘聚焦时通过 onPauseRequested/onResumeRequested 通知调用方暂停/恢复倒计时，
//    组件自身不持有计时状态。
//  - 关闭按钮与可选的单个动作按钮（如“撤销”）均为一次性触发，点击后不自行移除条目——
//    由调用方据此调用 dismissToast。

import { LitElement, css, html, nothing, type PropertyValues, type TemplateResult } from "lit";
import { customElement, property } from "lit/decorators.js";
import { deepActiveElement } from "../../a11y/keyboard-guard.js";
import { repeat } from "lit/directives/repeat.js";
import type { ToastItem } from "./toast-queue-store.ts";

@customElement("metre-toast")
export class MetreToast extends LitElement {
  @property({ attribute: false }) items: readonly ToastItem[] = [];
  @property({ attribute: false }) onDismiss: (id: string) => void = () => {};
  @property({ attribute: false }) onAction: (id: string, actionId: string) => void = () => {};
  @property({ attribute: false }) onPauseRequested: (id: string) => void = () => {};
  @property({ attribute: false }) onResumeRequested: (id: string) => void = () => {};
  @property({ type: String }) dismissLabel = "关闭";

  static override styles = css`
    :host {
      position: fixed;
      left: 50%;
      bottom: 24px;
      transform: translateX(-50%);
      display: flex;
      flex-direction: column;
      gap: 8px;
      z-index: 60;
      pointer-events: none;
    }
    .toast {
      pointer-events: auto;
      display: flex;
      align-items: center;
      gap: 12px;
      min-width: 200px;
      max-width: min(480px, calc(100vw - 32px));
      padding: 10px 12px;
      border-radius: 12px;
      background: var(--metre-card);
      border: 1px solid var(--metre-line);
      color: var(--metre-text);
      box-shadow: 0 10px 28px rgba(27, 26, 24, 0.14);
    }
    .toast[data-kind="success"] {
      border-left: 3px solid var(--metre-accent);
    }
    .toast[data-kind="undo"] {
      border-left: 3px solid var(--metre-accent);
    }
    .message {
      flex: 1 1 auto;
      min-width: 0;
      font-size: 13px;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    button {
      flex: 0 0 auto;
      border: 1px solid var(--metre-line);
      background: var(--metre-surface);
      cursor: pointer;
      font-size: 13px;
      padding: 4px 10px;
      border-radius: 999px;
      color: var(--metre-text);
    }
    .action {
      border-color: var(--metre-accent);
      background: var(--metre-accent-soft);
      color: var(--metre-accent);
      font-weight: 600;
    }
    .close {
      color: var(--metre-muted);
    }
    button:hover {
      background: var(--metre-sidebar-hover);
    }
    .action:hover {
      background: var(--metre-accent-soft);
    }
  `;

  // 按提示条节点区分两种暂停原因。队列移除条目后，不把暂停态带给下一条。
  private readonly pauses = new WeakMap<HTMLElement, { hover: boolean; focus: boolean }>();

  private updatePause(
    id: string,
    event: MouseEvent | FocusEvent,
    source: "hover" | "focus",
    active: boolean,
  ): void {
    const row = event.currentTarget;
    if (!(row instanceof HTMLElement)) {
      return;
    }
    if (source === "focus" && event.relatedTarget instanceof Node && row.contains(event.relatedTarget)) {
      return;
    }

    const state = this.pauses.get(row) ?? { hover: false, focus: false };
    const wasPaused = state.hover || state.focus;
    state[source] = active;
    this.pauses.set(row, state);
    const paused = state.hover || state.focus;
    if (paused !== wasPaused) {
      if (paused) {
        this.onPauseRequested(id);
      } else {
        this.onResumeRequested(id);
      }
    }
  }

  protected override update(changed: PropertyValues<this>): void {
    const focused = changed.has("items") ? this.shadowRoot?.activeElement : null;
    const row = focused?.closest(".toast");
    const index = row ? [...this.renderRoot.querySelectorAll(".toast")].indexOf(row) : -1;
    super.update(changed);
    if (index < 0 || focused?.isConnected || !this.isConnected) {
      return;
    }
    const doc = this.ownerDocument;
    const active = deepActiveElement(doc);
    if (active && active !== doc.body && active !== doc.documentElement) {
      return;
    }
    // Focus the row, never another close/undo action. Its focusin pauses the timer.
    const rows = this.renderRoot.querySelectorAll<HTMLElement>(".toast");
    rows[Math.min(index, rows.length - 1)]?.focus({ preventScroll: true });
  }

  override render(): TemplateResult {
    return html`${repeat(this.items, (item) => item.id, (item) => this.renderItem(item))}`;
  }

  private renderItem(item: ToastItem): TemplateResult {
    return html`
      <div
        class="toast"
        data-kind=${item.kind}
        role="status"
        aria-live="polite"
        tabindex="0"
        @mouseenter=${(event: MouseEvent) => this.updatePause(item.id, event, "hover", true)}
        @mouseleave=${(event: MouseEvent) => this.updatePause(item.id, event, "hover", false)}
        @focusin=${(event: FocusEvent) => this.updatePause(item.id, event, "focus", true)}
        @focusout=${(event: FocusEvent) => this.updatePause(item.id, event, "focus", false)}
      >
        <span class="message">${item.message}</span>
        ${item.action
          ? html`<button
              type="button"
              class="action"
              @click=${() => this.onAction(item.id, item.action!.actionId)}
            >
              ${item.action.label}
            </button>`
          : nothing}
        <button type="button" class="close" aria-label=${this.dismissLabel} @click=${() => this.onDismiss(item.id)}>
          ×
        </button>
      </div>
    `;
  }
}
