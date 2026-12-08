// Standalone Lit view for the settings panel (K8-3 settings slice): wraps
// the pure settings-store.ts state module into an independent, reusable
// custom element -- the view gap for <metre-settings-panel>. Holds no
// persistence or gateway state itself: `model` is a controlled property
// supplied by the caller (already-parsed via parseMetreSettings), and every
// interaction derives its next value through settings-store.ts's own pure
// update functions before dispatching it back out. Covers exactly the
// fields settings-store.ts actually declares -- send-key preference, high
// contrast, reduced motion, and the "new Metre web" grayscale switch --
// nothing fabricated (no theme/font-size controls; those fields do not
// exist in the store). Does not import from or modify settings-store.ts,
// metre-app.ts, main.ts or tokens.css.

import { LitElement, css, html, nothing, type TemplateResult } from "lit";
import { customElement, property } from "lit/decorators.js";
import {
  DEFAULT_METRE_SETTINGS,
  revertToLegacyInterface,
  withHighContrast,
  withNewMetreWebEnabled,
  withReducedMotion,
  withSendKey,
  type MetreSettingsState,
  type SendKeyPreference,
} from "./settings-store.ts";

/** Fired whenever any field changes, bubbles+composed, carries the full updated snapshot. */
export class MetreSettingsChangeEvent extends CustomEvent<{ settings: MetreSettingsState }> {
  static readonly eventType = "metre-settings-change";

  constructor(settings: MetreSettingsState) {
    super(MetreSettingsChangeEvent.eventType, {
      detail: { settings },
      bubbles: true,
      composed: true,
    });
  }
}

/** Fired when the "restore defaults" action resets every field, carries the default snapshot. */
export class MetreSettingsResetEvent extends CustomEvent<{ settings: MetreSettingsState }> {
  static readonly eventType = "metre-settings-reset";

  constructor(settings: MetreSettingsState) {
    super(MetreSettingsResetEvent.eventType, {
      detail: { settings },
      bubbles: true,
      composed: true,
    });
  }
}

/** Fired when the panel's close affordance is activated. No payload, matching metre-recap-bar's close contract. */
export class MetreSettingsCloseEvent extends CustomEvent<undefined> {
  static readonly eventType = "metre-settings-close";

  constructor() {
    super(MetreSettingsCloseEvent.eventType, { bubbles: true, composed: true });
  }
}

const SEND_KEY_LABEL: Record<SendKeyPreference, string> = {
  enter: "Enter 发送",
  "modifier-enter": "⌘/Ctrl + Enter 发送",
};

const SEND_KEY_OPTIONS: readonly SendKeyPreference[] = ["enter", "modifier-enter"];

@customElement("metre-settings-panel")
export class MetreSettingsPanel extends LitElement {
  @property({ attribute: false }) model: MetreSettingsState = DEFAULT_METRE_SETTINGS;

  static override styles = css`
    :host {
      display: block;
      font-family: var(--metre-sans);
      color: var(--metre-text);
      background: var(--metre-card);
      border: 1px solid var(--metre-line);
      border-radius: 16px;
      padding: 22px 24px;
      max-width: 360px;
      box-sizing: border-box;
      box-shadow: 0 18px 48px rgba(27, 26, 24, 0.14);
    }
    .header {
      display: flex;
      align-items: center;
      justify-content: space-between;
      margin-bottom: 16px;
      padding-bottom: 12px;
      border-bottom: 1px solid var(--metre-line);
    }
    .header h2 {
      margin: 0;
      font-size: 15px;
      font-weight: 600;
    }
    .close {
      border: 1px solid var(--metre-line);
      background: var(--metre-card);
      color: var(--metre-muted);
      cursor: pointer;
      font-size: 16px;
      line-height: 1;
      padding: 3px 8px;
      border-radius: 999px;
    }
    .close:hover {
      color: var(--metre-text);
      background: var(--metre-sidebar-hover);
    }
    section {
      margin-bottom: 18px;
    }
    section > label.section-label {
      display: block;
      margin: 0 0 8px;
      font-size: 12px;
      font-weight: 600;
      color: var(--metre-muted);
    }
    .choice-group {
      display: flex;
      gap: 8px;
    }
    .choice {
      flex: 1;
      border: 1px solid var(--metre-line-strong);
      background: var(--metre-card);
      color: var(--metre-text);
      border-radius: 999px;
      padding: 7px 10px;
      font-size: 12px;
      cursor: pointer;
      transition: background var(--motion-fast, 120ms) ease,
        border-color var(--motion-fast, 120ms) ease;
    }
    .choice[aria-checked="true"] {
      background: var(--metre-accent-soft);
      border-color: var(--metre-accent);
      color: var(--metre-accent);
    }
    .switch-row {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      padding: 8px 0;
      border-bottom: 1px solid var(--metre-line);
    }
    .switch-row:last-child {
      border-bottom: none;
    }
    .switch-row label {
      font-size: 13px;
      cursor: pointer;
    }
    .switch {
      position: relative;
      width: 34px;
      height: 20px;
      border-radius: 999px;
      border: 1px solid var(--metre-line-strong);
      background: var(--metre-bg);
      cursor: pointer;
      padding: 0;
      flex-shrink: 0;
    }
    .switch[aria-checked="true"] {
      background: var(--metre-accent);
      border-color: var(--metre-accent);
    }
    .switch .knob {
      position: absolute;
      top: 1px;
      left: 1px;
      width: 16px;
      height: 16px;
      border-radius: 50%;
      background: var(--metre-card);
      transition: transform var(--motion-fast, 120ms) ease;
    }
    .switch[aria-checked="true"] .knob {
      transform: translateX(14px);
    }
    .revert-link {
      display: block;
      margin-top: 8px;
      border: none;
      background: transparent;
      color: var(--metre-accent);
      font-size: 12px;
      cursor: pointer;
      padding: 0;
      text-align: left;
    }
    .reset-row {
      margin-top: 14px;
      padding-top: 14px;
      border-top: 1px solid var(--metre-line);
    }
    .reset-button {
      width: 100%;
      border: 1px solid var(--metre-line-strong);
      background: var(--metre-card);
      color: var(--metre-text);
      border-radius: 999px;
      padding: 9px 12px;
      font-size: 13px;
      cursor: pointer;
    }
    .reset-button:hover {
      background: var(--metre-sidebar-hover);
    }
    .reset-button:focus-visible,
    .choice:focus-visible,
    .switch:focus-visible,
    .close:focus-visible,
    .revert-link:focus-visible {
      outline: 2px solid var(--metre-accent);
      outline-offset: 2px;
    }
  `;

  override render(): TemplateResult {
    const { sendKey, highContrast, reducedMotion, newMetreWebEnabled } = this.model;
    return html`
      <div class="header">
        <h2 id="metre-settings-title">设置</h2>
        <button type="button" class="close" aria-label="关闭设置" @click=${this.onClose}>×</button>
      </div>

      <section aria-labelledby="send-key-label">
        <label class="section-label" id="send-key-label">发送键偏好</label>
        <div class="choice-group" role="radiogroup" aria-labelledby="send-key-label">
          ${SEND_KEY_OPTIONS.map(
            (option) => html`
              <button
                type="button"
                class="choice"
                role="radio"
                aria-checked=${sendKey === option}
                @click=${() => this.commitChange(withSendKey(this.model, option))}
              >
                ${SEND_KEY_LABEL[option]}
              </button>
            `,
          )}
        </div>
      </section>

      <section aria-labelledby="a11y-label">
        <label class="section-label" id="a11y-label">辅助功能</label>
        ${this.renderSwitchRow("high-contrast-label", "高对比度", highContrast, () =>
          this.commitChange(withHighContrast(this.model, !highContrast)),
        )}
        ${this.renderSwitchRow("reduced-motion-label", "减弱动效", reducedMotion, () =>
          this.commitChange(withReducedMotion(this.model, !reducedMotion)),
        )}
      </section>

      <section aria-labelledby="new-metre-label">
        <label class="section-label" id="new-metre-label">新版 Metre Web</label>
        ${this.renderSwitchRow(
          "new-metre-toggle-label",
          "启用新版界面（灰度）",
          newMetreWebEnabled,
          () => this.commitChange(withNewMetreWebEnabled(this.model, !newMetreWebEnabled)),
        )}
        ${newMetreWebEnabled
          ? html`<button type="button" class="revert-link" @click=${this.onRevertToLegacy}>
              回退旧版界面
            </button>`
          : nothing}
      </section>

      <div class="reset-row">
        <button type="button" class="reset-button" @click=${this.onResetDefaults}>恢复默认</button>
      </div>
    `;
  }

  private renderSwitchRow(
    labelId: string,
    labelText: string,
    checked: boolean,
    onToggle: () => void,
  ): TemplateResult {
    return html`
      <div class="switch-row">
        <label id=${labelId}>${labelText}</label>
        <button
          type="button"
          class="switch"
          role="switch"
          aria-checked=${checked}
          aria-labelledby=${labelId}
          @click=${onToggle}
        >
          <span class="knob"></span>
        </button>
      </div>
    `;
  }

  private commitChange(next: MetreSettingsState): void {
    this.model = next;
    this.dispatchEvent(new MetreSettingsChangeEvent(next));
  }

  private onRevertToLegacy(): void {
    this.commitChange(revertToLegacyInterface(this.model));
  }

  private onResetDefaults(): void {
    this.model = DEFAULT_METRE_SETTINGS;
    this.dispatchEvent(new MetreSettingsResetEvent(DEFAULT_METRE_SETTINGS));
  }

  private onClose(): void {
    this.dispatchEvent(new MetreSettingsCloseEvent());
  }
}

declare global {
  interface HTMLElementTagNameMap {
    "metre-settings-panel": MetreSettingsPanel;
  }
  interface HTMLElementEventMap {
    "metre-settings-change": MetreSettingsChangeEvent;
    "metre-settings-reset": MetreSettingsResetEvent;
    "metre-settings-close": MetreSettingsCloseEvent;
  }
}
