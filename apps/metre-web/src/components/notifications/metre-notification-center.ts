// Thin Lit view over notification-store.ts (K8-3 notifications slice).
//
// Renders the queue and delegates every state transition (mark-read,
// mark-all-read, clear, clear-all) back to the caller via events -- this
// component owns no notification state itself, same rule as
// metre-turn-item.ts. The lock-screen redaction in notification-redactor.ts
// MUST be applied by the caller before `items` reaches this component: it
// is rendered as-is here, with no fallback redaction, so a caller forgetting
// to redact is a caller bug, not something this view can mask.

import { LitElement, css, html, nothing, type PropertyValues, type TemplateResult } from "lit";
import { customElement, property } from "lit/decorators.js";
import { repeat } from "lit/directives/repeat.js";
import { deepActiveElement } from "../../a11y/keyboard-guard.js";
import type { MetreNotification, NotificationKind } from "./notification-store.js";

const KIND_LABELS: Readonly<Record<NotificationKind, string>> = Object.freeze({
  task_complete: "任务完成",
  approval_prompt: "待你审批",
  disconnect_anomaly: "连接异常",
});

/** Human-readable label for a notification kind. */
export function describeNotificationKind(kind: NotificationKind): string {
  return KIND_LABELS[kind] ?? kind;
}

export interface NotificationActionDetail {
  readonly id: string;
}

@customElement("metre-notification-center")
export class MetreNotificationCenter extends LitElement {
  @property({ attribute: false }) items: readonly MetreNotification[] = [];

  @property({ attribute: false }) returnFocusTo: HTMLButtonElement | null = null;

  static override styles = css`
    :host {
      display: block;
      border: 1px solid var(--metre-line);
      border-radius: 16px;
      background: var(--metre-card);
      box-shadow: 0 4px 16px rgba(0, 0, 0, 0.08);
      overflow: hidden;
    }
    .empty {
      padding: 16px;
      color: var(--metre-muted);
      text-align: center;
    }
    .toolbar {
      display: flex;
      justify-content: flex-end;
      gap: 8px;
      padding: 8px 10px;
      border-bottom: 1px solid var(--metre-line);
    }
    .toolbar button {
      border: 1px solid var(--metre-line);
      background: var(--metre-card);
      border-radius: 999px;
      padding: 4px 12px;
      cursor: pointer;
      color: var(--metre-text);
      transition: background var(--motion-fast, 160ms) ease, border-color var(--motion-fast, 160ms) ease;
    }
    .toolbar button:hover {
      background: var(--metre-sidebar-hover);
      border-color: var(--metre-accent);
    }
    ul {
      list-style: none;
      margin: 0;
      padding: 6px;
    }
    li {
      display: flex;
      align-items: flex-start;
      gap: 8px;
      padding: 8px 10px;
      margin-bottom: 2px;
      border-radius: 8px;
      border-left: 2px solid transparent;
      transition: background var(--motion-fast, 160ms) ease;
    }
    li:hover {
      background: var(--metre-sidebar-hover);
    }
    li[data-read="false"] {
      background: var(--metre-accent-soft);
      border-left-color: var(--metre-accent);
    }
    .body {
      flex: 1;
      display: flex;
      flex-direction: column;
      gap: 2px;
      min-width: 0;
    }
    .kind {
      font-size: 12px;
      color: var(--metre-muted);
    }
    .title {
      display: flex;
      align-items: baseline;
      gap: 4px;
      min-width: 0;
      font-weight: 600;
      color: var(--metre-text);
    }
    .title-label {
      min-width: 0;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    .count {
      flex: none;
      font-size: 12px;
      color: var(--metre-accent);
      white-space: nowrap;
    }
    .actions {
      display: flex;
      gap: 4px;
    }
    .actions button {
      border: 0;
      background: transparent;
      cursor: pointer;
      color: var(--metre-muted);
      border-radius: 999px;
      padding: 2px 6px;
      transition: background var(--motion-fast, 160ms) ease, color var(--motion-fast, 160ms) ease;
    }
    .actions button:hover {
      background: var(--metre-sidebar-hover);
      color: var(--metre-text);
    }
  `;

  protected override update(changed: PropertyValues<this>): void {
    const focused = changed.has("items") && this.classList.contains("notification-dropdown")
      ? this.shadowRoot?.activeElement
      : null;
    const row = focused?.closest("li");
    const anchors = row ? [row, row.nextElementSibling, row.previousElementSibling] : [];
    super.update(changed);

    if (!focused || focused.isConnected || !this.isConnected) {
      return;
    }
    const doc = this.ownerDocument;
    const active = deepActiveElement(doc);
    if (active && active !== doc.body && active !== doc.documentElement) {
      return;
    }
    // An updated list may remove the trigger itself. Park on a non-action anchor:
    // another Enter must not clear a notification, and Escape must still reach the tray.
    const anchor = anchors.find((el): el is HTMLElement => el instanceof HTMLElement && el.isConnected)
      ?? this.renderRoot.querySelector<HTMLElement>(".notification-region");
    anchor?.focus({ preventScroll: true });
  }

  protected override firstUpdated(): void {
    // The standalone list is not a popup and must not take focus.
    if (!this.classList.contains("notification-dropdown")) {
      return;
    }
    this.renderRoot
      .querySelector<HTMLElement>(".notification-region")
      ?.focus({ preventScroll: true });
  }

  private handleDropdownKeydown(event: KeyboardEvent): void {
    if (
      event.key !== "Escape" ||
      !event.defaultPrevented ||
      event.isComposing ||
      event.keyCode === 229
    ) {
      return;
    }
    // The live shell already owns Escape and dismissal. Only return to the
    // opener if that same event actually detached this tray.
    const opener = this.returnFocusTo;
    queueMicrotask(() => {
      if (this.isConnected || !opener?.isConnected) {
        return;
      }
      const doc = opener.ownerDocument;
      const focused = deepActiveElement(doc);
      if (!focused || focused === doc.body || focused === doc.documentElement) {
        opener.focus({ preventScroll: true });
      }
    });
  }

  override render(): TemplateResult {
    return html`
      <section
        class="notification-region"
        aria-label="通知中心"
        tabindex="-1"
        @keydown=${this.handleDropdownKeydown}
      >
        ${this.renderNotifications()}
      </section>
    `;
  }

  private renderNotifications(): TemplateResult {
    if (this.items.length === 0) {
      return html`<div class="empty" role="status">暂无通知</div>`;
    }
    return html`
      <div class="toolbar">
        <button type="button" @click=${this.handleMarkAllRead}>全部标为已读</button>
        <button type="button" @click=${this.handleClearAll}>清空</button>
      </div>
      <ul aria-label="通知列表">
        ${repeat(this.items, (item) => item.id, (item, index) => this.renderItem(item, index))}
      </ul>
    `;
  }

  private renderItem(item: MetreNotification, index: number): TemplateResult {
    const titleId = `notification-title-${index}`;
    return html`
      <li
        data-read=${item.read}
        aria-label=${item.title}
        tabindex=${this.classList.contains("notification-dropdown") ? "-1" : nothing}
      >
        <div class="body">
          <span class="kind">${describeNotificationKind(item.kind)}</span>
          <span class="title">
            <span class="title-label" id=${titleId}>${item.title}</span>
            ${item.count > 1 ? html`<span class="count">· ${item.count}</span>` : nothing}
          </span>
        </div>
        <div class="actions">
          ${!item.read
            ? html`<button
                type="button"
                aria-label="标为已读"
                aria-describedby=${titleId}
                @click=${() => this.handleMarkRead(item.id)}
              >
                已读
              </button>`
            : nothing}
          <button type="button" aria-label="清除" aria-describedby=${titleId} @click=${() => this.handleClear(item.id)}>
            ✕
          </button>
        </div>
      </li>
    `;
  }

  private handleMarkRead(id: string): void {
    this.dispatchEvent(
      new CustomEvent<NotificationActionDetail>("notification-mark-read", {
        detail: { id },
        bubbles: true,
        composed: true,
      }),
    );
  }

  private handleMarkAllRead(): void {
    this.dispatchEvent(new CustomEvent("notification-mark-all-read", { bubbles: true, composed: true }));
  }

  private handleClear(id: string): void {
    this.dispatchEvent(
      new CustomEvent<NotificationActionDetail>("notification-clear", {
        detail: { id },
        bubbles: true,
        composed: true,
      }),
    );
  }

  private handleClearAll(): void {
    this.dispatchEvent(new CustomEvent("notification-clear-all", { bubbles: true, composed: true }));
  }
}
