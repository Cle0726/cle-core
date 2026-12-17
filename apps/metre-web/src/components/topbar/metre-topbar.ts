// Metre topbar Lit view (K8-3 topbar). Thin renderer only: all branching on
// title/running/pane/lock state lives in the pure topbar-state.ts helper
// (fully unit tested); this component only wires DOM events and dispatches
// typed CustomEvents for the host to act on. No direct global DOM access,
// all colors via --metre-* tokens, no forced style overrides, zero third-party
// brand words.

import { LitElement, css, html, nothing, type TemplateResult } from "lit";
import { customElement, property } from "lit/decorators.js";
import { ClassicSwitchEvent } from "../../state/classic-switch.ts";
import {
  TOPBAR_PANE_MODES,
  buildTopbarViewModel,
  topbarPaneLabel,
  type TopbarPaneMode,
  type TopbarViewModelInput,
} from "./topbar-state.ts";

/** Fired when the user activates the hamburger button to toggle the main sidebar (#834). */
export class TopbarSidebarToggleEvent extends Event {
  static readonly type = "metre-topbar-sidebar-toggle";
  constructor() {
    super(TopbarSidebarToggleEvent.type, { bubbles: true, composed: true });
  }
}

/** Fired when the user picks one of the topbar's own pane buttons (总谱 / 差异 / 工作台). */
export class TopbarPaneSelectEvent extends CustomEvent<{ mode: TopbarPaneMode }> {
  static readonly type = "metre-topbar-pane-select";
  constructor(mode: TopbarPaneMode, readonly opener: HTMLButtonElement | null = null) {
    super(TopbarPaneSelectEvent.type, { detail: { mode }, bubbles: true, composed: true });
  }
}

/** Fired when the user activates the day/night theme toggle. */
export class TopbarThemeToggleEvent extends Event {
  static readonly type = "metre-topbar-theme-toggle";
  constructor() {
    super(TopbarThemeToggleEvent.type, { bubbles: true, composed: true });
  }
}

/** Fired when the user activates the lock button to lock Metre. */
export class TopbarLockEvent extends Event {
  static readonly type = "metre-topbar-lock";
  constructor() {
    super(TopbarLockEvent.type, { bubbles: true, composed: true });
  }
}

/** Fired when the user activates the "?" shortcuts-help entry. */
export class TopbarShortcutsHelpEvent extends CustomEvent<{
  readonly pointerOpener: HTMLButtonElement | null;
}> {
  static readonly type = "metre-topbar-shortcuts-help";
  constructor(pointerOpener: HTMLButtonElement | null = null) {
    super(TopbarShortcutsHelpEvent.type, { detail: { pointerOpener }, bubbles: true, composed: true });
  }
}

/** Fired when the user activates the bell button to open the notification center. */
export class TopbarNotificationsEvent extends Event {
  static readonly type = "metre-topbar-notifications";
  constructor() {
    super(TopbarNotificationsEvent.type, { bubbles: true, composed: true });
  }
}

/** Fired when the user activates the topbar settings entry to open `<metre-settings-panel>`. */
export class TopbarSettingsEvent extends Event {
  static readonly type = "metre-open-settings";
  constructor() {
    super(TopbarSettingsEvent.type, { bubbles: true, composed: true });
  }
}

@customElement("metre-topbar")
export class MetreTopbar extends LitElement implements TopbarViewModelInput {
  @property({ attribute: false }) sessionLabel: string | undefined = undefined;
  @property({ type: Number }) runningCount = 0;
  @property({ attribute: false }) activePaneMode: TopbarViewModelInput["activePaneMode"] = null;
  @property({ type: Boolean }) locked = false;
  @property({ type: String }) theme: "light" | "dark" = "light";
  /** Whether the main sidebar is currently expanded, for the hamburger's aria-expanded. */
  @property({ type: Boolean, attribute: "sidebar-expanded" }) sidebarExpanded = true;
  /** Unread notification count for the bell button's badge; 0 hides the badge. */
  @property({ type: Number, attribute: "unread-count" }) unreadCount = 0;
  @property({ attribute: false }) notificationsExpanded: boolean | undefined = undefined;

  static override styles = css`
    :host {
      container-type: inline-size;
      display: flex;
      align-items: center;
      gap: 8px;
      height: 100%;
      padding: 0 12px;
      box-sizing: border-box;
      background: var(--metre-bg);
      border-bottom: none;
      color: var(--metre-text);
    }
    button {
      min-inline-size: 24px;
      border: none;
      background: transparent;
      color: inherit;
      cursor: pointer;
      border-radius: 8px;
      padding: 6px 8px;
      font-size: 13px;
    }
    button:hover:not(:disabled) {
      background: var(--metre-sidebar-hover);
    }
    button:disabled {
      color: var(--metre-muted);
      cursor: not-allowed;
    }
    .topbar-nav-toggle {
      flex: 0 0 auto;
      font-size: 16px;
      line-height: 1;
      padding: 6px 10px;
    }
    .title {
      flex: 1 1 auto;
      min-width: 0;
      container: metre-session-title / inline-size;
      font-size: 14px;
      font-weight: 500;
    }
    .title-text {
      display: block;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    /* Less than two em is not useful title space. Keep the accessible
       heading and tooltip, without painting a cropped glyph near the controls. */
    @container metre-session-title (max-width: 2em) {
      .title-text {
        opacity: 0;
      }
    }
    .running-pill {
      flex: 0 0 auto;
      border-radius: 999px;
      border: 1px solid var(--metre-line-strong);
      padding: 4px 10px;
      font-size: 12px;
      color: var(--metre-accent);
    }
    .running-pill:hover:not(:disabled) {
      background: var(--metre-accent-soft);
    }
    .pane-group {
      flex: 0 0 auto;
      display: flex;
      gap: 4px;
      border-left: 1px solid var(--metre-line);
      border-right: 1px solid var(--metre-line);
      padding: 0 8px;
    }
    .pane-button[aria-pressed="true"] {
      background: var(--metre-accent-soft);
      color: var(--metre-accent);
      font-weight: 600;
    }
    .actions {
      flex: 0 0 auto;
      display: flex;
      gap: 2px;
    }
    .notifications-button {
      display: inline-flex;
      align-items: center;
      gap: 3px;
    }
    .unread-badge {
      flex: none;
      box-sizing: border-box;
      min-width: 14px;
      height: 14px;
      padding: 0 3px;
      border-radius: 999px;
      background: var(--metre-accent);
      color: var(--metre-surface);
      font-size: 10px;
      line-height: 14px;
      text-align: center;
    }

    /* Docking can leave a much narrower topbar than the viewport. Compact
       the groups that cannot shrink without hiding or reordering controls. */
    @media (max-width: 600px) {
      :host {
        gap: 3px;
        padding-inline: 4px;
      }
    }
    @media (max-width: 350px) {
      :host {
        gap: 1px;
        padding-inline: 1px;
      }
    }
    @container (max-width: 600px) {
      :host {
        gap: 3px;
        padding-inline: 4px;
      }
      .classic-switch span {
        display: none;
      }
      .classic-switch::before {
        content: "↩";
      }
      button {
        min-inline-size: 26px;
        min-block-size: 26px;
        padding-inline: 3px;
      }
      .topbar-nav-toggle {
        padding-inline: 4px;
      }
      .pane-group {
        gap: 2px;
        padding-inline: 3px;
      }
      .pane-button {
        white-space: nowrap;
      }
      .actions {
        gap: 1px;
      }
      .running-pill {
        flex: 0 1 auto;
        max-inline-size: 52px;
        box-sizing: border-box;
        padding-inline: 3px;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
      }
    }
    /* Both side panels can leave under 360px at the 920px dock breakpoint.
       Keep every action reachable, even with an unread count. */
    @container (max-width: 390px) {
      button {
        min-inline-size: 24px;
      }
      .pane-group {
        gap: 1px;
        padding-inline: 1px;
      }
      .pane-button {
        padding-inline: 1px;
        font-size: 12px;
      }
      .notifications-button {
        position: relative;
        justify-content: center;
      }
      .unread-badge {
        position: absolute;
        top: -6px;
        right: 0;
      }
    }
  `;

  private onHamburgerClick(): void {
    this.dispatchEvent(new TopbarSidebarToggleEvent());
  }

  private onPaneButtonClick(mode: TopbarPaneMode, event: MouseEvent): void {
    const opener = (mode === "workbench" || mode === "diff") &&
      event.currentTarget instanceof HTMLButtonElement
      ? event.currentTarget
      : null;
    this.dispatchEvent(new TopbarPaneSelectEvent(mode, opener));
  }

  private onRunningPillClick(): void {
    this.dispatchEvent(new TopbarPaneSelectEvent("score"));
  }

  private onThemeClick(): void {
    this.dispatchEvent(new TopbarThemeToggleEvent());
  }

  private onLockClick(): void {
    this.dispatchEvent(new TopbarLockEvent());
  }

  private onClassicClick(): void {
    if (!this.locked) {
      this.dispatchEvent(new ClassicSwitchEvent("metre"));
    }
  }

  private onShortcutsHelpClick(event: MouseEvent): void {
    // Keyboard-generated click has detail 0 and keeps the existing focus path.
    const pointerOpener =
      event.detail > 0 && event.currentTarget instanceof HTMLButtonElement
        ? event.currentTarget
        : null;
    this.dispatchEvent(new TopbarShortcutsHelpEvent(pointerOpener));
  }

  private onNotificationsClick(): void {
    this.dispatchEvent(new TopbarNotificationsEvent());
  }

  private onSettingsClick(): void {
    this.dispatchEvent(new TopbarSettingsEvent());
  }

  private renderPaneGroup(writeDisabled: boolean, activeTopbarPane: TopbarPaneMode | null): TemplateResult {
    return html`
      <div class="pane-group" role="group" aria-label="切换右栏视图">
        ${TOPBAR_PANE_MODES.map(
          (mode) => html`
            <button
              type="button"
              class="pane-button"
              aria-pressed=${activeTopbarPane === mode}
              ?disabled=${writeDisabled}
              @click=${(event: MouseEvent) => this.onPaneButtonClick(mode, event)}
            >
              ${topbarPaneLabel(mode)}
            </button>
          `,
        )}
      </div>
    `;
  }

  override render(): TemplateResult {
    const model = buildTopbarViewModel({
      sessionLabel: this.sessionLabel,
      runningCount: this.runningCount,
      activePaneMode: this.activePaneMode,
      locked: this.locked,
    });

    return html`
      <button
        type="button"
        class="topbar-nav-toggle"
        data-testid="topbar-nav-toggle"
        aria-expanded=${this.sidebarExpanded}
        aria-label="切换侧边栏"
        @click=${this.onHamburgerClick}
      >
        ☰
      </button>
      <span class="title" role="heading" aria-level="1" aria-label=${model.title} title=${model.title}>
        <span class="title-text">${model.title}</span>
      </span>
      ${model.runningLabel
        ? html`
            <button
              type="button"
              class="running-pill"
              title=${model.runningLabel}
              ?disabled=${model.writeDisabled}
              @click=${this.onRunningPillClick}
            >
              ${model.runningLabel}
            </button>
          `
        : nothing}
      ${this.renderPaneGroup(model.writeDisabled, model.activeTopbarPane)}
      <div class="actions">
        <button
          type="button"
          class="notifications-button"
          aria-label="通知"
          aria-expanded=${this.notificationsExpanded ?? nothing}
          @click=${this.onNotificationsClick}
        >
          <span class="bell-glyph" aria-hidden="true">\u{1F514}</span>
          ${this.unreadCount > 0
            ? html`<span class="unread-badge">${this.unreadCount > 99 ? "99+" : this.unreadCount}</span>`
            : nothing}
        </button>
        <button type="button" aria-label="切换日/夜主题" @click=${this.onThemeClick}>
          ${this.theme === "dark" ? "☀" : "☽"}
        </button>
        <button type="button" aria-label="锁定 Metre" @click=${this.onLockClick}>\u{1F512}</button>
        <button
          type="button"
          data-testid="topbar-settings"
          aria-label="打开设置"
          @click=${this.onSettingsClick}
        >
          ⚙
        </button>
        <button
          type="button"
          class="classic-switch"
          data-testid="topbar-classic-switch"
          aria-label="切回经典版"
          title="切回经典版"
          ?disabled=${model.writeDisabled}
          @click=${this.onClassicClick}
        >
          <span>切回经典版</span>
        </button>
        <button type="button" aria-label="快捷键一览" @click=${this.onShortcutsHelpClick}>?</button>
      </div>
    `;
  }
}

declare global {
  interface HTMLElementTagNameMap {
    "metre-topbar": MetreTopbar;
  }
}
