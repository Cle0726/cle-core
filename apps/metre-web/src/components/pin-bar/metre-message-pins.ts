// "已置顶 N 条" bar at the top of the conversation (K6 migration of the
// legacy laolao-metre-pins.js injection). Pure presentation over the pins the
// timeline owns: no storage, no gateway access, no window globals.
//
// Collapsed by default; expanding lists each pin (who said it + preview) with
// a jump button and an unpin button. A jump the host cannot satisfy (message
// not in the loaded history window) shows a status line instead. After an
// unpin from the list, focus moves to the unpin button now at the same
// position (or the previous one, or the toggle) rather than falling to <body>.

import { LitElement, css, html, nothing, type PropertyValues, type TemplateResult } from "lit";
import { customElement, property, state } from "lit/decorators.js";
import { repeat } from "lit/directives/repeat.js";
import { deepActiveElement } from "../../a11y/keyboard-guard.js";
import { isImeEvent } from "../../a11y/shortcut-router.js";
import type { MessagePin } from "./message-pins.ts";

export const PIN_NOT_LOADED_STATUS = "这条不在已经加载的记录里，往上翻能找到。";

@customElement("metre-message-pins")
export class MetreMessagePins extends LitElement {
  /** An ID is unique within one session, not across the whole pin store. */
  @property({ attribute: false }) sessionKey = "";
  @property({ attribute: false }) pins: readonly MessagePin[] = [];
  /** Returns false when the pinned message is not in the loaded history. */
  @property({ attribute: false }) onJump: (id: string) => boolean = () => false;
  @property({ attribute: false }) onUnpin: (id: string) => void = () => {};

  /** Expanded list; collapsed by default and toggled by the bar's own header button. */
  @property({ attribute: false }) open = false;
  @state() private missingPinId: string | null = null;

  /** Index of the unpin button that had focus when it was clicked. */
  private refocusUnpinAt: number | null = null;

  static override styles = css`
    :host {
      display: block;
    }
    .bar {
      box-sizing: border-box;
      /* The timeline column adds an 18px gap below; 6 + 18 matches the original 24px. */
      margin: 6px 0;
      border: 1px solid var(--metre-line-strong);
      border-radius: 4px;
      background: var(--metre-surface);
      color: var(--metre-text);
      font-family: var(--metre-sans);
    }
    .toggle {
      display: block;
      width: 100%;
      padding: 6px 10px;
      border: 0;
      background: transparent;
      color: var(--metre-muted);
      font: 12px/1.4 var(--metre-sans);
      text-align: left;
      cursor: pointer;
    }
    .toggle::before {
      content: "▸";
      display: inline-block;
      margin-right: 6px;
      color: var(--metre-accent);
    }
    .toggle[aria-expanded="true"]::before {
      transform: rotate(90deg);
    }
    .list {
      margin: 0;
      padding: 0 4px 4px;
      list-style: none;
      max-height: 200px;
      overflow-y: auto;
      border-top: 1px solid var(--metre-line);
    }
    .item {
      display: flex;
      align-items: center;
      gap: 4px;
    }
    .go {
      display: flex;
      flex: 1;
      min-width: 0;
      gap: 8px;
      padding: 5px 6px;
      border: 0;
      border-radius: 3px;
      background: transparent;
      color: var(--metre-text);
      font: 13px/1.4 var(--metre-sans);
      text-align: left;
      cursor: pointer;
    }
    .role {
      flex: none;
      color: var(--metre-muted);
      font-size: 11px;
      line-height: 1.8;
    }
    .text {
      min-width: 0;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    /* Border-only button: 80% muted keeps the outline at >= 3:1 against the bar. */
    .unpin {
      flex: none;
      min-height: 24px;
      padding: 3px 8px;
      border: 1px solid color-mix(in srgb, var(--metre-muted) 80%, var(--metre-line-strong));
      border-radius: 3px;
      background: transparent;
      color: var(--metre-text);
      font: 11px/1.4 var(--metre-sans);
      cursor: pointer;
    }
    .toggle:is(:hover, :focus-visible),
    .go:is(:hover, :focus-visible),
    .unpin:is(:hover, :focus-visible) {
      background: var(--metre-sidebar-hover);
      color: var(--metre-text);
    }
    .status {
      margin: 0;
      padding: 2px 10px 6px;
      color: var(--metre-muted);
      font-size: 12px;
    }
    .status:empty {
      display: none;
    }
  `;

  protected override willUpdate(changed: PropertyValues<this>): void {
    if (
      this.missingPinId !== null &&
      (changed.has("sessionKey") ||
        (changed.has("pins") && !this.pins.some((pin) => pin.id === this.missingPinId)))
    ) {
      this.missingPinId = null;
    }
  }

  private readonly handleListEscape = (event: KeyboardEvent): void => {
    if (
      !this.open ||
      event.defaultPrevented ||
      event.key !== "Escape" ||
      event.ctrlKey ||
      event.metaKey ||
      event.altKey ||
      event.shiftKey ||
      isImeEvent(event)
    ) {
      return;
    }
    const root = this.shadowRoot;
    const focused = root?.activeElement;
    if (
      !focused?.matches(".list button.go, .list button.unpin") ||
      event.composedPath()[0] !== focused
    ) {
      return;
    }
    const toggle = root?.querySelector<HTMLButtonElement>("button.toggle");
    if (!toggle?.isConnected || toggle.disabled) {
      return;
    }
    event.preventDefault();
    this.open = false;
    // Restore focus before Lit detaches the row. Waiting for an update could
    // steal focus already moved by the user or a neighbouring control.
    toggle.focus({ preventScroll: true });
  };

  override render(): TemplateResult | typeof nothing {
    if (this.pins.length === 0) {
      return nothing;
    }
    return html`
      <section class="bar" aria-label="置顶的消息" @keydown=${this.handleListEscape}>
        <button
          type="button"
          class="toggle"
          aria-expanded=${String(this.open)}
          @click=${() => this.handleToggle()}
        >已置顶 ${this.pins.length} 条</button>
        ${this.open
          ? html`
              <ul class="list">
                ${repeat(
                  this.pins,
                  (pin) => pin.id,
                  (pin, index) => this.renderPin(pin, index),
                )}
              </ul>
              <p class="status" role="status">${this.missingPinId === null ? "" : PIN_NOT_LOADED_STATUS}</p>
            `
          : nothing}
      </section>
    `;
  }

  private renderPin(pin: MessagePin, index: number): TemplateResult {
    const sessionKey = this.sessionKey;
    return html`
      <li class="item">
        <button type="button" class="go" @click=${() => this.handleJump(sessionKey, pin.id)}>
          <span class="role">${pin.role === "user" ? "你" : "Metre"}</span>
          <span class="text">${pin.text || "（没有文字）"}</span>
        </button>
        <button
          type="button"
          class="unpin"
          @keydown=${(event: KeyboardEvent) => {
            // Focus moves to the next unpin button before the key may be released.
            if (event.key === "Enter" && event.repeat) {
              event.preventDefault();
            }
          }}
          aria-label=${`取消置顶：${pin.text.slice(0, 30)}`}
          @click=${() => this.handleUnpin(sessionKey, pin.id, index)}
        >取消置顶</button>
      </li>
    `;
  }

  override updated(changed: PropertyValues<this>): void {
    const at = this.refocusUnpinAt;
    if (at === null) {
      return;
    }
    this.refocusUnpinAt = null;
    // A later focus move takes precedence over the pending unpin fallback.
    const doc = this.ownerDocument;
    const active = deepActiveElement(doc);
    if (changed.has("sessionKey") || (active && active !== doc.body && active !== doc.documentElement)) {
      return;
    }
    const root = this.renderRoot as ShadowRoot;
    const buttons = root.querySelectorAll<HTMLButtonElement>(".unpin");
    const target = buttons[Math.min(at, buttons.length - 1)] ?? root.querySelector<HTMLButtonElement>(".toggle");
    target?.focus({ preventScroll: true });
  }

  private handleToggle(): void {
    this.open = !this.open;
  }

  private handleJump(sessionKey: string, id: string): void {
    if (sessionKey !== this.sessionKey) {
      return;
    }
    this.missingPinId = this.onJump(id) ? null : id;
  }

  private handleUnpin(sessionKey: string, id: string, index: number): void {
    if (sessionKey !== this.sessionKey) {
      return;
    }
    this.refocusUnpinAt = index;
    this.onUnpin(id);
  }
}

declare global {
  interface HTMLElementTagNameMap {
    "metre-message-pins": MetreMessagePins;
  }
}
