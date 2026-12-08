// K8-3 2.8 运行中排队：composer 上方的队列条（`<metre-composer-queue>`）。
//
// 只负责渲染当前会话的排队消息，并把用户操作以 `metre-queue-action` 冒泡给宿主；排队、续发、
// steer 的逻辑都在 controllers/live-send-queue.ts。每条：序号、截断原文、状态标签，以及
// 上移 / 下移 / 插入（立即追加：打断当前轮，先发这条）/ 编辑（取回到输入框）/ 删除。队列暂停（失败或
// 点了停止）时首行显示「已暂停」和「继续」。没有观察器、计时器、全局变量。

import { LitElement, css, html, nothing } from "lit";
import { customElement, property } from "lit/decorators.js";
import {
  canSteerQueueItem,
  clipQueueText,
  queueItemTag,
  queueItemText,
  type ComposerQueueItem,
} from "../../state/composer-queue-store.ts";

export const QUEUE_ACTION_EVENT = "metre-queue-action";

export type QueueActionKind = "up" | "down" | "edit" | "steer" | "remove" | "resume";

export interface QueueActionDetail {
  readonly action: QueueActionKind;
  /** The queue item the action targets; `null` for `resume`. */
  readonly id: string | null;
}

const CLIP_LIMIT = 80;

@customElement("metre-composer-queue")
export class MetreComposerQueue extends LitElement {
  @property({ attribute: false }) items: readonly ComposerQueueItem[] = [];
  @property({ type: Boolean }) paused = false;
  /** Disables every action (disconnected / locked / guard). */
  @property({ type: Boolean }) disabled = false;

  static override styles = css`
    :host {
      display: block;
      margin: 0 0 8px;
    }
    :host([hidden]) {
      display: none;
    }
    .card {
      box-sizing: border-box;
      max-height: min(220px, 34vh);
      overflow: auto;
      padding: 4px;
      border: 1px solid var(--metre-line-strong);
      border-radius: 8px;
      background: var(--metre-surface);
      color: var(--metre-text);
      font: 400 13px/1.4 var(--metre-sans, system-ui, sans-serif);
    }
    .paused {
      display: flex;
      align-items: center;
      gap: 8px;
      padding: 4px 6px 6px;
      border-bottom: 1px solid var(--metre-line);
      color: var(--metre-muted);
      font-size: 12px;
    }
    .paused span {
      flex: 1;
    }
    ol {
      margin: 0;
      padding: 0;
      list-style: none;
    }
    li {
      display: flex;
      align-items: center;
      gap: 6px;
      min-height: 30px;
      padding: 2px 4px 2px 6px;
      border-radius: 6px;
    }
    li:hover {
      background: var(--metre-sidebar-hover);
    }
    .index {
      flex: none;
      width: 16px;
      color: var(--metre-muted);
      font: 500 11px/1 var(--metre-mono, ui-monospace, monospace);
      font-variant-numeric: tabular-nums;
      text-align: right;
    }
    .text {
      flex: 1;
      min-width: 0;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    .tag {
      flex: none;
      padding: 1px 6px;
      border: 1px solid color-mix(in srgb, var(--metre-accent) 40%, transparent);
      border-radius: 4px;
      color: var(--metre-accent);
      font-size: 11px;
      line-height: 16px;
    }
    .tag.failed {
      border-color: color-mix(in srgb, var(--metre-danger, #c0392b) 50%, transparent);
      color: var(--metre-danger, #c0392b);
    }
    .actions {
      display: inline-flex;
      flex: none;
      gap: 2px;
    }
    button {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      min-width: 26px;
      height: 26px;
      padding: 0 6px;
      border: 0;
      border-radius: 5px;
      background: transparent;
      color: var(--metre-text);
      font: 400 12px/1 var(--metre-sans, system-ui, sans-serif);
      cursor: pointer;
    }
    button:hover:not(:disabled) {
      background: color-mix(in srgb, var(--metre-text) 8%, transparent);
    }
    button:focus-visible {
      outline: 2px solid var(--metre-accent);
      outline-offset: 1px;
    }
    button:disabled {
      color: var(--metre-muted);
      opacity: 0.55;
      cursor: default;
    }
    .resume {
      border: 1px solid color-mix(in srgb, var(--metre-accent) 45%, transparent);
      color: var(--metre-accent);
    }
  `;

  override render() {
    if (this.items.length === 0) {
      return nothing;
    }
    const last = this.items.length - 1;
    return html`
      <div class="card" part="queue">
        ${this.paused
          ? html`<div class="paused" role="status">
              <span>已暂停</span>
              <button
                type="button"
                class="resume"
                ?disabled=${this.disabled}
                @click=${() => this.emit("resume", null)}
              >
                继续
              </button>
            </div>`
          : nothing}
        <ol aria-label="排队消息">
          ${this.items.map((item, index) => {
            const tag = queueItemTag(item);
            const steering = item.kind === "steered";
            const locked = this.disabled || steering;
            return html`<li data-id=${item.id}>
              <span class="index" aria-hidden="true">${index + 1}</span>
              <span class="text" title=${queueItemText(item)}
                >${clipQueueText(queueItemText(item), CLIP_LIMIT)}</span
              >
              ${tag
                ? html`<span class="tag ${item.sendState === "failed" ? "failed" : ""}">${tag}</span>`
                : nothing}
              <span class="actions">
                <button
                  type="button"
                  data-action="up"
                  aria-label="上移"
                  ?disabled=${locked || index === 0}
                  @click=${() => this.emit("up", item.id)}
                >
                  ↑
                </button>
                <button
                  type="button"
                  data-action="down"
                  aria-label="下移"
                  ?disabled=${locked || index === last}
                  @click=${() => this.emit("down", item.id)}
                >
                  ↓
                </button>
                <button
                  type="button"
                  data-action="steer"
                  ?disabled=${locked || !canSteerQueueItem(item)}
                  @click=${() => this.emit("steer", item.id)}
                >
                  插入
                </button>
                <button
                  type="button"
                  data-action="edit"
                  ?disabled=${locked}
                  @click=${() => this.emit("edit", item.id)}
                >
                  编辑
                </button>
                <button
                  type="button"
                  data-action="remove"
                  aria-label="删除"
                  ?disabled=${locked}
                  @click=${() => this.emit("remove", item.id)}
                >
                  ×
                </button>
              </span>
            </li>`;
          })}
        </ol>
      </div>
    `;
  }

  private emit(action: QueueActionKind, id: string | null): void {
    this.dispatchEvent(
      new CustomEvent<QueueActionDetail>(QUEUE_ACTION_EVENT, {
        detail: { action, id },
        bubbles: true,
        composed: true,
      }),
    );
  }
}

declare global {
  interface HTMLElementTagNameMap {
    "metre-composer-queue": MetreComposerQueue;
  }
}
