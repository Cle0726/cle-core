// Thin Lit view for message- and session-level action menus
// (K8-3-FRONTEND-DESIGN.md §3.4 table B row 3 "顶层浮层/Popover": close the
// top-most layer and return focus to the anchor, never pass through to the
// drawer/board underneath). All decision logic lives in
// `./action-menu-state.js`; this component renders that model, forwards
// keydown events through `handleActionMenuKeydown`, and restores focus to
// the trigger button via `FocusManager` on close. Activating an item is
// surfaced as an `action-menu-activated` CustomEvent -- the host is
// responsible for actually performing the action (copy/pin/rename/...).
//
// `role="menu"` / `role="menuitem"` only; no third-party brand words, no
// subtitle/explainer text, no `!important`.

import { LitElement, css, html, nothing, type PropertyValues, type TemplateResult } from "lit";
import { customElement, property, state } from "lit/decorators.js";
import type { FocusManager } from "../../a11y/focus-manager.js";
import {
  INITIAL_ACTION_MENU_STATE,
  firstEnabledIndex,
  handleActionMenuKeydown,
  openActionMenu,
  type ActionMenuItem,
  type ActionMenuKeyEvent,
  type ActionMenuState,
} from "./action-menu-state.js";

export interface ActionMenuActivatedEventDetail {
  readonly id: string;
}

const NAVIGATION_KEYS = new Set(["ArrowDown", "ArrowUp", "Home", "End", "Enter", "Escape"]);

@customElement("metre-action-menu")
export class MetreActionMenu extends LitElement {
  @property({ attribute: false }) items: readonly ActionMenuItem[] = [];
  @property({ attribute: false }) anchorEl: HTMLElement | null = null;
  @property({ attribute: false }) focusManager: FocusManager | null = null;
  /** Unique id for this menu's FocusManager layer; defaults to a fixed id, override when multiple menus can coexist. */
  @property({ type: String }) layerId = "action-menu";

  @state() private menuState: ActionMenuState = INITIAL_ACTION_MENU_STATE;
  // A closed layer may remain mounted while its items refresh. Only a new
  // connection can reopen it; an open but empty menu still accepts late items.
  @state() private dismissed = false;
  private transferRowFocus = false;

  static override styles = css`
    :host {
      display: block;
      font-family: var(--metre-sans);
    }
    ul {
      list-style: none;
      margin: 0;
      padding: 6px;
      display: flex;
      flex-direction: column;
      gap: 2px;
      background: var(--metre-card);
      border: 1px solid var(--metre-line);
      border-radius: 12px;
      box-shadow: 0 12px 32px rgba(27, 26, 24, 0.14);
    }
    li[role="menuitem"] {
      padding: 6px 10px;
      border-radius: 8px;
      cursor: pointer;
      color: var(--metre-text);
      outline: none;
      transition: background var(--motion-fast, 120ms) ease;
    }
    li[aria-disabled="true"] {
      color: var(--metre-muted);
      cursor: default;
    }
    li[data-active="true"] {
      background: var(--metre-accent-soft);
      box-shadow: inset 2px 0 0 var(--metre-accent);
      color: var(--metre-accent);
    }
    li[data-pending-confirm="true"] {
      color: var(--metre-danger);
    }
  `;

  override connectedCallback(): void {
    super.connectedCallback();
    this.dismissed = false;
    this.menuState = openActionMenu(this.items);
    this.focusManager?.pushLayer({
      id: this.layerId,
      anchorEl: this.anchorEl,
      onDismiss: () => {
        this.dismissed = true;
      },
    });
  }

  override disconnectedCallback(): void {
    super.disconnectedCallback();
    if (this.focusManager?.hasLayer(this.layerId) === true) {
      this.focusManager.dismissLayer(this.layerId);
    }
  }

  protected override willUpdate(changed: PropertyValues<this>): void {
    if (this.dismissed || !changed.has("items")) {
      return;
    }
    // Items may arrive after connection, or the current row may become disabled.
    const { activeIndex, pendingConfirmId } = this.menuState;
    const activeItem = activeIndex === null ? undefined : this.items[activeIndex];
    if (!activeItem || activeItem.disabled) {
      // Capture focus before Lit removes the row or its tabindex. An external
      // focus target must not be disturbed by a background items update.
      this.transferRowFocus = this.shadowRoot?.activeElement?.matches('[role="menuitem"]') === true;
      this.menuState = { activeIndex: firstEnabledIndex(this.items), pendingConfirmId: null };
    } else if (pendingConfirmId !== null && (activeItem.id !== pendingConfirmId || !activeItem.destructive)) {
      // A different action may now occupy the same enabled row.
      this.menuState = { activeIndex, pendingConfirmId: null };
    }
  }

  protected override updated(): void {
    if (!this.transferRowFocus) {
      return;
    }
    this.transferRowFocus = false;
    const next = this.renderRoot.querySelector<HTMLElement>('[role="menuitem"][tabindex="0"]');
    (next ?? this.anchorEl)?.focus();
  }

  private closeViaFocusManager(): void {
    this.dismissed = true;
    if (this.focusManager?.hasLayer(this.layerId) === true) {
      // dismissLayer() calls onDismiss() and restores focus to anchorEl -- this is the
      // single place focus returns to the trigger, matching the design doc's "关闭当前
      // 最顶层一项，焦点归还触发锚点，绝不穿透" contract.
      this.focusManager.dismissLayer(this.layerId);
    }
  }

  private handleKeydown(event: KeyboardEvent): void {
    if (!NAVIGATION_KEYS.has(event.key)) {
      return;
    }
    // Holding Enter is one gesture, never a second confirmation.
    if (event.key === "Enter" && event.repeat) {
      event.preventDefault();
      event.stopPropagation();
      return;
    }
    const keyEvent: ActionMenuKeyEvent = { key: event.key };
    const outcome = handleActionMenuKeydown(this.items, this.menuState, keyEvent);
    if (outcome.type === "ignored") {
      return;
    }
    // This layer owns every other outcome: never let it reach an outer Escape handler
    // or scroll the page on ArrowUp/Down/Home/End.
    event.stopPropagation();
    event.preventDefault();
    if (outcome.type === "navigate") {
      this.menuState = outcome.nextState;
      const { activeIndex } = outcome.nextState;
      if (activeIndex !== null) {
        this.renderRoot.querySelectorAll<HTMLElement>('[role="menuitem"]')[activeIndex]?.focus();
      }
      return;
    }
    if (outcome.type === "close") {
      this.menuState = outcome.nextState;
      this.closeViaFocusManager();
      return;
    }
    if (outcome.type === "confirm-pending") {
      this.menuState = outcome.nextState;
      return;
    }
    // activate
    this.menuState = outcome.nextState;
    this.dispatchEvent(
      new CustomEvent<ActionMenuActivatedEventDetail>("action-menu-activated", {
        detail: { id: outcome.item.id },
        bubbles: true,
        composed: true,
      }),
    );
    this.closeViaFocusManager();
  }

  private handleItemClick(item: ActionMenuItem, index: number): void {
    if (item.disabled) {
      return;
    }
    const outcome = handleActionMenuKeydown(
      this.items,
      { activeIndex: index, pendingConfirmId: this.menuState.pendingConfirmId },
      { key: "Enter" },
    );
    if (outcome.type === "confirm-pending") {
      this.menuState = outcome.nextState;
      return;
    }
    if (outcome.type === "activate") {
      this.menuState = outcome.nextState;
      this.dispatchEvent(
        new CustomEvent<ActionMenuActivatedEventDetail>("action-menu-activated", {
          detail: { id: outcome.item.id },
          bubbles: true,
          composed: true,
        }),
      );
      this.closeViaFocusManager();
    }
  }

  private renderItem(item: ActionMenuItem, index: number): TemplateResult {
    const isActive = !this.dismissed && this.menuState.activeIndex === index;
    const isPendingConfirm = this.menuState.pendingConfirmId === item.id;
    return html`
      <li
        role="menuitem"
        aria-disabled=${item.disabled ? "true" : "false"}
        data-active=${isActive ? "true" : "false"}
        data-pending-confirm=${isPendingConfirm ? "true" : "false"}
        tabindex=${item.disabled ? nothing : isActive ? 0 : -1}
        @focus=${() => {
          if (!item.disabled && this.menuState.activeIndex !== index) {
            this.menuState = { activeIndex: index, pendingConfirmId: null };
          }
        }}
        @click=${() => this.handleItemClick(item, index)}
      >
        ${isPendingConfirm ? `${item.label}？` : item.label}
      </li>
    `;
  }

  override render(): TemplateResult | typeof nothing {
    if (this.items.length === 0) {
      return nothing;
    }
    return html`
      <ul role="menu" @keydown=${(event: KeyboardEvent) => this.handleKeydown(event)}>
        ${this.items.map((item, index) => this.renderItem(item, index))}
      </ul>
    `;
  }
}

declare global {
  interface HTMLElementTagNameMap {
    "metre-action-menu": MetreActionMenu;
  }
}
