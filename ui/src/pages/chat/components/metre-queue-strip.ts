/* K6: laolao-metre-queue.js —— Metre 的「待发送」排队（11-24 第 5 轮追加 A，用户：「这个排队框也太大了」）。
 * 原生 .chat-queue 留在原位；在 Metre 里它自己的标题和大卡片列表藏掉（styles/chat/metre-queue.css），
 * 换成这里画的一条，宽度和输入框一样、贴着输入框上沿：
 *   收起（默认）：一行 30px：「待发送 2 · 第一条的前 30 个字…」＋「展开」「全部清掉」。
 *   展开：每条一行 28px，文字和输入框里的字左对齐；每条有 上移 / 下移、编辑（放回输入框、从队列里拿掉）、
 *     「现在插话」（原生 steerQueuedChatMessage）、删除。最多露 4 条，多了在框里滚。
 * 由 renderChatQueue 直接渲染，数据就是原生面板的队列；删除 / 插话 / 编辑 / 换顺序都走 chat-pane 传进来的回调，
 * 不改别人的 DOM、不挂 window 全局、不加定时器和观察器。只在 Metre 里显示：开关只在 CSS（data-laolao-mode）。 */
import { LitElement, html, nothing } from "lit";
import { property, state } from "lit/decorators.js";
import { ifDefined } from "lit/directives/if-defined.js";
import type { ChatQueueItem } from "../../../lib/chat/chat-types.ts";

export const METRE_QUEUE_TAG = "laolao-metre-queue";
const PEEK_CHARS = 30;
const TAG_LABEL: Readonly<Record<string, string>> = {
  steered: "确认追加中",
  unconfirmed: "送达待确认",
  failed: "发送失败",
};

type QueueEntry = Pick<ChatQueueItem, "id" | "text" | "kind" | "sendState" | "attachments">;

/** 这一条在框里显示的字：空白压成一个空格；没字时按有没有附件写「（附件）」/「（空）」。 */
export function metreQueueText(item: Pick<ChatQueueItem, "text" | "attachments">): string {
  const text = String(item.text ?? "")
    .replace(/\s+/g, " ")
    .trim();
  if (text) {
    return text;
  }
  return item.attachments?.length ? "（附件）" : "（空）";
}

/** 状态小字：已插话 → 确认追加中；送达待确认 / 发送失败；其余不写。 */
export function metreQueueTag(item: Pick<ChatQueueItem, "kind" | "sendState">): string {
  const key = item.kind === "steered" ? "steered" : item.sendState;
  return key ? (TAG_LABEL[key] ?? "") : "";
}

/** 按字（码点）截断，超出补「…」。 */
export function clipMetreQueueText(text: string, limit: number): string {
  const chars = [...text];
  return chars.length > limit ? `${chars.slice(0, limit).join("")}…` : text;
}

/** 框里出现的条目：和原生队列同一口径（正在发出的那条不算）。 */
export function metreQueueVisible<T extends Pick<ChatQueueItem, "sendState">>(
  queue: readonly T[],
): T[] {
  return queue.filter((item) => item.sendState !== "sending");
}

/**
 * 上移 / 下移：和框里相邻的那条在整条队列里对调位置（原注入直接改 pane.state.chatQueue）。
 * 到头了、或找不到时返回 null，调用方什么都不做。
 */
export function moveMetreQueueItem<T extends Pick<ChatQueueItem, "id" | "sendState">>(
  queue: readonly T[],
  id: string,
  direction: "up" | "down",
): T[] | null {
  const visible = metreQueueVisible(queue);
  const index = visible.findIndex((item) => item.id === id);
  const neighbor = direction === "up" ? index - 1 : index + 1;
  if (index < 0 || neighbor < 0 || neighbor >= visible.length) {
    return null;
  }
  const next = [...queue];
  const a = next.indexOf(visible[index]);
  const b = next.indexOf(visible[neighbor]);
  [next[a], next[b]] = [next[b], next[a]];
  return next;
}

export type MetreQueueRow = {
  id: string;
  text: string;
  tag: string;
  sendState?: string;
  canUp: boolean;
  canDown: boolean;
  canSteer: boolean;
};

export type MetreQueueView = {
  label: string;
  expanded: boolean;
  peek: string;
  rows: MetreQueueRow[];
};

/** 这一条要画什么；队列空了返回 null（整条拿掉）。 */
export function metreQueueView(
  items: readonly QueueEntry[],
  open: boolean,
  steerAvailable: boolean,
): MetreQueueView | null {
  if (!items.length) {
    return null;
  }
  return {
    label: `待发送 ${items.length}`,
    expanded: open,
    peek: open ? "" : clipMetreQueueText(metreQueueText(items[0]), PEEK_CHARS),
    rows: open
      ? items.map((item, index) => ({
          id: item.id,
          text: metreQueueText(item),
          tag: metreQueueTag(item),
          sendState: item.sendState,
          canUp: index > 0,
          canDown: index < items.length - 1,
          canSteer: steerAvailable && item.kind !== "steered",
        }))
      : [],
  };
}

export type MetreQueueHandlers = {
  onRemove: (id: string) => void;
  onSteer?: (id: string) => void;
  onEdit?: (id: string) => void;
  onMove?: (id: string, direction: "up" | "down") => void;
};

type Action = "toggle" | "clear" | "up" | "down" | "edit" | "steer" | "remove";

export class MetreQueueStrip extends LitElement {
  @property({ attribute: false }) items: QueueEntry[] = [];
  @property({ attribute: false }) sessionKey = "";
  @property({ attribute: false }) handlers: MetreQueueHandlers | null = null;
  @state() private open = false;

  private readonly onResize = () => this.place();
  private perchScope: HTMLElement | null = null;

  override createRenderRoot() {
    return this;
  }

  override connectedCallback() {
    super.connectedCallback();
    window.addEventListener("resize", this.onResize);
    window.addEventListener("laolao:modechange", this.onResize);
  }

  override disconnectedCallback() {
    window.removeEventListener("resize", this.onResize);
    window.removeEventListener("laolao:modechange", this.onResize);
    this.clearPerchHeight();
    super.disconnectedCallback();
  }

  /** 换会话：收起（原注入的 pinkie:session-selected）。 */
  protected override willUpdate(changed: Map<PropertyKey, unknown>) {
    if (changed.has("sessionKey") && changed.get("sessionKey") !== undefined) {
      this.open = false;
    }
  }

  protected override updated() {
    this.place();
  }

  /** 测试和截图用：当前是否展开。 */
  get expanded(): boolean {
    return this.open;
  }

  private act(kind: Action, id = "") {
    const handlers = this.handlers;
    if (kind === "toggle") {
      this.open = !this.open;
      return;
    }
    if (!handlers) {
      return;
    }
    if (kind === "clear") {
      for (const queuedId of this.items.map((item) => item.id)) {
        handlers.onRemove(queuedId);
      }
    } else if (kind === "up" || kind === "down") {
      handlers.onMove?.(id, kind);
    } else if (kind === "edit") {
      handlers.onEdit?.(id);
      requestAnimationFrame(() => {
        const pane = this.closest("openclaw-chat-pane") ?? this.ownerDocument;
        pane.querySelector<HTMLTextAreaElement>(".agent-chat__composer-combobox textarea")?.focus();
      });
    } else if (kind === "steer") {
      handlers.onSteer?.(id);
    } else if (kind === "remove") {
      handlers.onRemove(id);
    }
  }

  private button(
    label: string,
    kind: Action,
    id = "",
    glyph = label,
    disabled = false,
    expanded?: boolean,
  ) {
    return html`<button
      class="metre-queue__btn metre-queue__btn--${kind}"
      type="button"
      data-act=${kind}
      data-id=${id}
      aria-label=${label}
      aria-expanded=${ifDefined(expanded === undefined ? undefined : String(expanded))}
      data-pinkie-tooltip=${label}
      ?disabled=${disabled}
      @click=${(event: Event) => {
        event.preventDefault();
        event.stopPropagation();
        this.act(kind, id);
      }}
    >
      ${glyph}
    </button>`;
  }

  /**
   * 宽度和输入框一样；文字起点和输入框里的字对齐；下沿贴着输入框上沿（量一次，算出要补的下边距）。
   * 变量名沿用 --pk-mq-*，碧琪皮肤里还没删的同名规则读到的也是同一组数。不在 Metre（本元素不显示）时不量。
   */
  private place() {
    const host = this.parentElement;
    if (
      !host ||
      !this.items.length ||
      this.ownerDocument.documentElement.dataset.laolaoMode !== "metre" ||
      getComputedStyle(this).display === "none"
    ) {
      this.clearPerchHeight();
      return;
    }
    const pane = this.closest<HTMLElement>("openclaw-chat-pane");
    const combobox = (pane ?? this.ownerDocument).querySelector<HTMLElement>(
      ".agent-chat__composer-combobox",
    );
    const textarea = combobox?.querySelector("textarea");
    if (!combobox || !textarea) {
      return;
    }
    const c = combobox.getBoundingClientRect();
    if (c.width <= 0) {
      return;
    }
    const t = textarea.getBoundingClientRect();
    if (this.perchScope !== pane) {
      this.clearPerchHeight();
      this.perchScope = pane;
    }
    pane?.style.setProperty("--pk-mq-h", `${Math.ceil(this.getBoundingClientRect().height)}px`);
    host.style.setProperty("--pk-mq-w", `${Math.round(c.width)}px`);
    // 减去这一条自己 1px 的边
    host.style.setProperty("--pk-mq-pad", `${Math.max(8, Math.round(t.left - c.left) - 1)}px`);
    const gap = Math.round(c.top - host.getBoundingClientRect().bottom);
    const mb = Number.parseFloat(host.style.getPropertyValue("--pk-mq-mb")) || 0;
    if (gap !== 0 && Math.abs(gap) < 80) {
      host.style.setProperty("--pk-mq-mb", `${mb - gap}px`);
    }
  }

  private clearPerchHeight(): void {
    this.perchScope?.style.removeProperty("--pk-mq-h");
    this.perchScope = null;
  }

  override render() {
    const view = metreQueueView(this.items, this.open, Boolean(this.handlers?.onSteer));
    if (!view) {
      return nothing;
    }
    return html`<div
      class="metre-queue"
      role="region"
      aria-label="待发送"
      data-open=${String(view.expanded)}
    >
      <div class="metre-queue__bar">
        <span class="metre-queue__count">${view.label}</span>
        ${view.expanded
          ? html`<span class="metre-queue__peek"></span>`
          : html`<span class="metre-queue__sep">·</span
              ><span class="metre-queue__peek">${view.peek}</span>`}
        ${this.button(
          view.expanded ? "收起" : "展开",
          "toggle",
          "",
          view.expanded ? "收起" : "展开",
          false,
          view.expanded,
        )}
        ${this.button("全部清掉", "clear")}
      </div>
      ${view.expanded
        ? html`<ol class="metre-queue__list">
            ${view.rows.map(
              (row) =>
                html`<li
                  class="metre-queue__row"
                  data-id=${row.id}
                  data-state=${row.sendState ?? ""}
                >
                  <span class="metre-queue__text">${row.text}</span>
                  ${row.tag ? html`<span class="metre-queue__tag">${row.tag}</span>` : nothing}
                  <span class="metre-queue__acts">
                    ${this.button("上移", "up", row.id, "↑", !row.canUp)}
                    ${this.button("下移", "down", row.id, "↓", !row.canDown)}
                    ${this.button("编辑（放回输入框）", "edit", row.id, "编辑")}
                    ${this.button("现在插话发出去", "steer", row.id, "插话", !row.canSteer)}
                    ${this.button("删除", "remove", row.id, "×")}
                  </span>
                </li>`,
            )}
          </ol>`
        : nothing}
    </div>`;
  }
}

if (!customElements.get(METRE_QUEUE_TAG)) {
  customElements.define(METRE_QUEUE_TAG, MetreQueueStrip);
}

declare global {
  interface HTMLElementTagNameMap {
    "laolao-metre-queue": MetreQueueStrip;
  }
}
