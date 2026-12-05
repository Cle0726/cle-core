// Lock-screen-aware notification center panel (K8-3 notifications slice).
//
// Thin Lit wrapper, same shape as metre-timeline.ts: all real logic lives
// in notification-store.ts (queue/unread) and notification-redactor.ts
// (lock-screen redaction) -- this component only renders whatever
// redactAllForDisplay() hands it and forwards user actions (mark-read,
// dismiss, mark-all-read) back out as events. It never reads `sensitive`
// or raw item content itself and never bypasses the redactor: `locked`
// flows straight into redactAllForDisplay() on every render.

import { LitElement, css, html, nothing, type TemplateResult } from "lit";
import { customElement, property } from "lit/decorators.js";
import type { NotificationItem } from "./notification-store.js";
import { redactAllForDisplay, type RedactedNotificationView } from "./notification-redactor.js";

export const NOTIFICATION_READ_EVENT = "metre-notification-read";
export const NOTIFICATION_DISMISS_EVENT = "metre-notification-dismiss";
export const NOTIFICATION_MARK_ALL_READ_EVENT = "metre-notification-mark-all-read";

export interface NotificationActionDetail {
  readonly id: string;
}

@customElement("metre-notification-center")
export class MetreNotificationCenter extends LitElement {
  @property({ attribute: false }) items: readonly NotificationItem[] = [];

  @property({ type: Boolean }) locked = false;

  static override styles = css`
    :host {
      display: block;
    }
    .empty {
      padding: 16px;
      color: var(--metre-muted);
      text-align: center;
    }
    .header {
      display: flex;
      align-items: center;
      justify-content: space-between;
      padding: 8px 12px;
    }
    .mark-all {
      border: none;
      background: none;
      color: var(--metre-accent);
      cursor: pointer;
      font-size: 13px;
    }
    ul {
      list-style: none;
      margin: 0;
      padding: 0;
    }
    li {
      display: flex;
      align-items: flex-start;
      justify-content: space-between;
      gap: 8px;
      padding: 8px 12px;
      border-bottom: 1px solid var(--metre-line);
      cursor: pointer;
    }
    li[data-unread="true"] {
      background: var(--metre-surface-raised);
    }
    .title {
      font-weight: 600;
    }
    .body {
      color: var(--metre-muted);
      font-size: 13px;
    }
    .dismiss {
      border: none;
      background: none;
      color: var(--metre-muted);
      cursor: pointer;
      flex-shrink: 0;
    }
  `;

  override render(): TemplateResult {
    const views = redactAllForDisplay(this.items, this.locked);
    if (views.length === 0) {
      return html`<div class="empty">暂无通知</div>`;
    }
    const hasUnread = this.items.some((item) => !item.read);
    return html`
      <div class="header">
        <span>通知</span>
        ${hasUnread
          ? html`<button type="button" class="mark-all" @click=${() => this.handleMarkAllRead()}>
              全部标为已读
            </button>`
          : nothing}
      </div>
      <ul>
        ${views.map((view) => this.renderItem(view))}
      </ul>
    `;
  }

  private renderItem(view: RedactedNotificationView): TemplateResult {
    return html`
      <li data-unread=${view.read ? "false" : "true"} @click=${() => this.handleRead(view.id)}>
        <div>
          <div class="title">${view.title}</div>
          <div class="body">${view.body}</div>
        </div>
        <button
          type="button"
          class="dismiss"
          @click=${(event: Event) => this.handleDismiss(event, view.id)}
        >
          ✕
        </button>
      </li>
    `;
  }

  private handleRead(id: string): void {
    this.dispatchActionEvent(NOTIFICATION_READ_EVENT, id);
  }

  private handleDismiss(event: Event, id: string): void {
    event.stopPropagation();
    this.dispatchActionEvent(NOTIFICATION_DISMISS_EVENT, id);
  }

  private handleMarkAllRead(): void {
    this.dispatchEvent(new CustomEvent(NOTIFICATION_MARK_ALL_READ_EVENT, { bubbles: true, composed: true }));
  }

  private dispatchActionEvent(type: string, id: string): void {
    this.dispatchEvent(
      new CustomEvent<NotificationActionDetail>(type, {
        detail: { id },
        bubbles: true,
        composed: true,
      }),
    );
  }
}
