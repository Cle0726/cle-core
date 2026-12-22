// K8-3 W5: 紧凑 30px 待发送排队条（`<metre-queue-strip>`）。
// 纯展示 + 事件派发组件：全部文本裁剪、状态标签与可插话判定均复用
// `../../state/composer-queue-store.ts`，零 !important、零硬编码色值、零品牌词、
// 零多余说明文字。

import { LitElement, css, html, nothing, type PropertyValues, type TemplateResult } from "lit";
import { customElement, property, state } from "lit/decorators.js";
import { repeat } from "lit/directives/repeat.js";
import {
  canSteerQueueItem,
  clipQueueText,
  queueItemInFlight,
  queueItemTag,
  queueItemText,
  type ComposerQueueItem,
} from "../../state/composer-queue-store.ts";

export const QUEUE_REMOVE_EVENT = "metre-queue-remove";
export const QUEUE_STEER_EVENT = "metre-queue-steer";
export const QUEUE_REORDER_EVENT = "metre-queue-reorder";
export const QUEUE_EDIT_EVENT = "metre-queue-edit";
export const QUEUE_RESUME_EVENT = "metre-queue-resume";
export const QUEUE_CLEAR_EVENT = "metre-queue-clear";

export interface QueueSessionEventDetail {
  readonly sessionKey: string;
}

export interface QueueItemEventDetail {
  readonly id: string;
}

export interface QueueEditEventDetail extends QueueItemEventDetail {
  readonly focusOrigin?: Element;
}

export interface QueueReorderEventDetail {
  readonly id: string;
  readonly direction: "up" | "down";
}

const COLLAPSED_PREVIEW_LIMIT = 30;

@customElement("metre-queue-strip")
export class MetreQueueStrip extends LitElement {
  @property({ attribute: false }) items: readonly ComposerQueueItem[] = [];
  @property({ attribute: false }) sessionRevision = 0;
  @property({ type: Boolean, reflect: true }) disabled = false;

  @property({ type: Boolean }) paused = false;

  @state() private expanded = false;
  private removedRowFocus: Element | null = null;
  private retainedRowButton: HTMLButtonElement | null = null;

  static override styles = css`
    :host {
      display: block;
      width: 100%;
      box-sizing: border-box;
      font-family: var(--metre-sans);
      color: var(--metre-text);
    }
    .strip {
      border: 1px solid var(--metre-line-strong);
      border-bottom: 0;
      border-radius: 10px 10px 0 0;
      background: var(--metre-surface);
      overflow: hidden;
      font-size: 12.5px;
      line-height: 20px;
    }
    .bar,
    .row {
      display: flex;
      align-items: center;
      gap: 6px;
      box-sizing: border-box;
      padding: 0 8px 0 12px;
    }
    .bar {
      height: 30px;
      min-height: 30px;
    }
    .count {
      flex: none;
      font-weight: 600;
      color: var(--metre-text);
      white-space: nowrap;
    }
    .sep {
      flex: none;
      color: var(--metre-muted);
    }
    .peek,
    .text {
      flex: 1 1 auto;
      min-width: 0;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
      color: var(--metre-text);
    }
    .tag {
      flex: none;
      font-size: 11.5px;
      color: var(--metre-muted);
      white-space: nowrap;
    }
    .row[data-state="failed"] .tag,
    .bar[data-state="failed"] .tag {
      color: var(--metre-danger);
    }
    .list {
      margin: 0;
      padding: 0;
      list-style: none;
      border-top: 1px solid var(--metre-line);
      max-height: 112px;
      overflow-y: auto;
    }
    .row {
      height: 28px;
      min-height: 28px;
      border-top: 1px solid var(--metre-line);
    }
    .row:first-child {
      border-top: 0;
    }
    .row:hover {
      background: var(--metre-sidebar-hover);
    }
    .acts {
      display: flex;
      flex: none;
      align-items: center;
      gap: 2px;
    }
    button {
      flex: none;
      box-sizing: border-box;
      height: 22px;
      min-width: 22px;
      padding: 0 6px;
      border: 0;
      border-radius: 5px;
      background: transparent;
      color: var(--metre-muted);
      font: inherit;
      font-size: 12px;
      line-height: 22px;
      cursor: pointer;
      transition:
        color var(--motion-fast, 150ms) ease,
        background-color var(--motion-fast, 150ms) ease;
    }
    button:hover:not(:disabled),
    button:focus-visible:not(:disabled) {
      background: var(--metre-sidebar-hover);
      color: var(--metre-text);
    }
    button.steer:hover:not(:disabled),
    button.steer:focus-visible:not(:disabled) {
      color: var(--metre-accent);
    }
    button:disabled {
      opacity: 0.35;
      cursor: not-allowed;
    }
    :host([data-reduce-motion]) button {
      transition: none;
    }
    @media (prefers-reduced-motion: reduce) {
      button {
        transition: none;
      }
    }
  `;

  protected override willUpdate(changed: PropertyValues<this>): void {
    const sessionChanged = changed.has("sessionRevision");
    if (!sessionChanged && this.expanded && changed.has("items")) {
      const button = this.shadowRoot?.activeElement;
      this.retainedRowButton = button instanceof HTMLButtonElement && button.closest(".row") ? button : null;
    }
    if (this.expanded && (sessionChanged || (changed.has("items") && this.items.length === 0))) {
      const focused = this.shadowRoot?.activeElement;
      if (sessionChanged && this.items.length > 0 && focused?.closest(".row")) {
        this.removedRowFocus = focused;
      }
      this.expanded = false;
    }
  }

  protected override updated(): void {
    const removed = this.removedRowFocus;
    this.removedRowFocus = null;
    const retained = this.retainedRowButton;
    this.retainedRowButton = null;
    const doc = this.ownerDocument;
    const focused = doc.activeElement;
    if (!focused || focused === doc.body || focused === doc.documentElement) {
      // Moving a keyed row may blur its button. Restore only that same surviving
      // control, never a recycled neighbor, disabled action or external focus.
      if (retained?.isConnected && !retained.disabled) {
        retained.focus({ preventScroll: true });
      } else if (
        (removed && !removed.isConnected) ||
        (retained?.classList.contains("remove") && !retained.isConnected)
      ) {
        // A removed cancel button has no safe row successor. Keep keyboard
        // navigation in this queue without targeting the next destructive action.
        this.renderRoot.querySelector<HTMLButtonElement>(".toggle")?.focus({ preventScroll: true });
      }
    }
  }

  override render(): TemplateResult | typeof nothing {
    if (this.items.length === 0) {
      return nothing;
    }
    const head = this.items[0]!;
    const headTag = queueItemTag(head);
    const expanded = this.expanded;

    return html`
      <div
        class="strip"
        role="region"
        aria-label="待发送队列"
        data-testid="composer-queue-strip"
        data-open=${String(expanded)}
      >
        <div class="bar" data-state=${head.sendState ?? ""}>
          <span class="count">待发送 ${this.items.length}</span>
          ${!expanded
            ? html`
                <span class="sep" aria-hidden="true">·</span>
                <span class="peek">${clipQueueText(queueItemText(head), COLLAPSED_PREVIEW_LIMIT)}</span>
                ${headTag ? html`<span class="tag">${headTag}</span>` : nothing}
              `
            : html`<span class="peek"></span>`}
          <span class="acts">
            ${this.paused
              ? html`<button
                  type="button"
                  class="resume"
                  @keydown=${this.guardActionRepeat}
                  ?disabled=${this.disabled}
                  @click=${this.queueAction(() => {
                    if (this.paused) {
                      this.emitQueueAction(QUEUE_RESUME_EVENT);
                    }
                  })}
                >
                  继续
                </button>`
              : nothing}
            ${!expanded
              ? html`
                  <button
                    type="button"
                    class="steer"
                    @keydown=${this.guardActionRepeat}
                    aria-description="打断当前这一轮并马上发送"
                    ?disabled=${this.disabled || !canSteerQueueItem(head)}
                    @click=${this.queueAction(() => this.emitSteer(head.id))}
                  >
                    插话
                  </button>
                `
              : nothing}
            <button
              type="button"
              class="toggle"
              aria-expanded=${String(expanded)}
              @click=${this.toggleExpanded}
            >
              ${expanded ? "收起" : "展开"}
            </button>
            ${this.items.length === 1 && !expanded
              ? html`
                  <button
                    type="button"
                    class="remove"
                    @keydown=${this.guardActionRepeat}
                    aria-label="取消排队"
                    ?disabled=${this.disabled || queueItemInFlight(head)}
                    @click=${this.queueAction(() => this.emitRemove(head.id))}
                  >
                    ×
                  </button>
                `
              : html`
                  <button
                    type="button"
                    class="clear"
                    @keydown=${this.guardActionRepeat}
                    aria-label="全部清空"
                    ?disabled=${!this.canClear}
                    @click=${this.queueAction(this.emitClear)}
                  >
                    清空
                  </button>
                `}
          </span>
        </div>
        ${expanded ? this.renderList() : nothing}
      </div>
    `;
  }

  private renderList(): TemplateResult {
    return html`
      <ol class="list">
        ${repeat(this.items, (item) => item.id, (item, index) => {
          const tag = queueItemTag(item);
          return html`
            <li class="row" data-id=${item.id} data-state=${item.sendState ?? ""}>
              <span class="text">${queueItemText(item)}</span>
              ${tag ? html`<span class="tag">${tag}</span>` : nothing}
              <span class="acts">
                <button
                  type="button"
                  class="up"
                  aria-label="上移"
                  ?disabled=${this.disabled ||
                  index === 0 ||
                  queueItemInFlight(item) ||
                  queueItemInFlight(this.items[index - 1])}
                  @click=${this.queueAction(() => this.emitReorder(item.id, "up"))}
                >
                  ↑
                </button>
                <button
                  type="button"
                  class="down"
                  aria-label="下移"
                  ?disabled=${this.disabled ||
                  index === this.items.length - 1 ||
                  queueItemInFlight(item) ||
                  queueItemInFlight(this.items[index + 1])}
                  @click=${this.queueAction(() => this.emitReorder(item.id, "down"))}
                >
                  ↓
                </button>
                <button
                  type="button"
                  class="edit"
                  aria-label="编辑"
                  ?disabled=${this.disabled || queueItemInFlight(item)}
                  @click=${this.queueAction(() => this.emitEdit(item.id))}
                >
                  编辑
                </button>
                <button
                  type="button"
                  class="steer"
                  @keydown=${this.guardActionRepeat}
                  aria-description="打断当前这一轮并马上发送"
                  ?disabled=${this.disabled || !canSteerQueueItem(item)}
                  @click=${this.queueAction(() => this.emitSteer(item.id))}
                >
                  插话
                </button>
                <button
                  type="button"
                  class="remove"
                  aria-label="取消排队"
                  ?disabled=${this.disabled || queueItemInFlight(item)}
                  @click=${this.queueAction(() => this.emitRemove(item.id))}
                >
                  ×
                </button>
              </span>
            </li>
          `;
        })}
      </ol>
    `;
  }

  private readonly toggleExpanded = (): void => {
    this.expanded = !this.expanded;
  };

  // An old button may still be enabled until Lit paints the new queue.
  private queueAction(action: () => void): () => void {
    const renderedItems = this.items;
    return () => {
      if (!this.disabled && this.items === renderedItems) {
        action();
      }
    };
  }

  private emitRemove(id: string): void {
    this.dispatchEvent(
      new CustomEvent<QueueItemEventDetail>(QUEUE_REMOVE_EVENT, {
        detail: { id },
        bubbles: true,
        composed: true,
      }),
    );
  }

  private guardActionRepeat(event: KeyboardEvent): void {
    // Compact buttons can retain focus across queue head and session changes.
    if (event.key === "Enter" && event.repeat) {
      event.preventDefault();
    }
  }

  private emitSteer(id: string): void {
    this.dispatchEvent(
      new CustomEvent<QueueItemEventDetail>(QUEUE_STEER_EVENT, {
        detail: { id },
        bubbles: true,
        composed: true,
      }),
    );
  }

  private emitReorder(id: string, direction: "up" | "down"): void {
    this.dispatchEvent(
      new CustomEvent<QueueReorderEventDetail>(QUEUE_REORDER_EVENT, {
        detail: { id, direction },
        bubbles: true,
        composed: true,
      }),
    );
  }

  private emitEdit(id: string): void {
    const focused = this.shadowRoot?.activeElement;
    const focusedRow = focused?.closest<HTMLElement>(".row");
    const focusOrigin = focusedRow?.dataset.id === id ? focused : null;
    this.dispatchEvent(
      new CustomEvent<QueueEditEventDetail>(QUEUE_EDIT_EVENT, {
        detail: focusOrigin ? { id, focusOrigin } : { id },
        bubbles: true,
        composed: true,
      }),
    );
  }

  private get canClear(): boolean {
    return !this.disabled && this.items.some((item) => !queueItemInFlight(item));
  }

  private readonly emitClear = (): void => {
    // The DOM can still contain the old enabled button until Lit repaints.
    if (!this.canClear) {
      return;
    }
    this.emitQueueAction(QUEUE_CLEAR_EVENT);
  };

  private emitQueueAction(type: typeof QUEUE_CLEAR_EVENT | typeof QUEUE_RESUME_EVENT): void {
    const sessionKey = this.items[0]?.sessionKey;
    this.dispatchEvent(new CustomEvent<QueueSessionEventDetail | null>(type, {
      detail: sessionKey ? { sessionKey } : null,
      bubbles: true,
      composed: true,
    }));
  }
}

declare global {
  interface HTMLElementTagNameMap {
    "metre-queue-strip": MetreQueueStrip;
  }
}
