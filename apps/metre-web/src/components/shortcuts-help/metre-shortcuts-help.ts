// Thin Lit dialog for the "?" / Ctrl+/ shortcuts cheat sheet
// (K8-3-FRONTEND-DESIGN.md §3.4, rows 7-8). Pure presentational view: it only
// renders whatever `open`/`groups`/`platformOrUserAgent` it is given and
// forwards the user's dismiss intent as a `close-requested` CustomEvent --
// the actual open/close bookkeeping, FocusManager layer, and ShortcutRouter
// registration live in `./shortcuts-help-controller.ts`, same split as
// metre-offline-banner.ts's model-vs-view convention.
//
// Scope note: wiring this component + its controller into metre-app.ts (or
// any other host surface) is left to that host's own PR, matching the scope
// note already on metre-offline-banner.ts and shortcuts-help-controller.ts.

import { LitElement, css, html, nothing, type TemplateResult } from "lit";
import { customElement, property } from "lit/decorators.js";
import {
  SHORTCUT_CHEAT_SHEET_GROUPS,
  type ShortcutGroup,
} from "../search/shortcut-cheat-sheet.js";
import { detectShortcutPlatform, formatShortcutKeys } from "./key-glyph.js";

function defaultPlatformOrUserAgent(): string {
  if (typeof navigator === "undefined") {
    return "";
  }
  return navigator.platform || navigator.userAgent || "";
}

@customElement("metre-shortcuts-help")
export class MetreShortcutsHelp extends LitElement {
  @property({ type: Boolean }) open = false;

  @property({ attribute: false }) groups: readonly ShortcutGroup[] = SHORTCUT_CHEAT_SHEET_GROUPS;

  /** Caller-supplied platform/user-agent string so glyph output is deterministic in tests; defaults to the browser's own navigator. */
  @property({ attribute: false }) platformOrUserAgent: string = defaultPlatformOrUserAgent();

  static override styles = css`
    :host {
      display: contents;
    }
    .backdrop {
      position: fixed;
      inset: 0;
      background: rgba(0, 0, 0, 0.45);
      display: flex;
      align-items: center;
      justify-content: center;
      z-index: 1000;
    }
    .dialog {
      display: flex;
      flex-direction: column;
      width: min(560px, 90vw);
      max-height: 80vh;
      overflow: auto;
      background: var(--metre-surface);
      border: 1px solid var(--metre-line-strong);
      border-radius: 8px;
      padding: 20px 24px;
      font-family: var(--metre-sans);
      color: var(--metre-text);
    }
    .header {
      display: flex;
      align-items: center;
      justify-content: space-between;
      margin-bottom: 12px;
    }
    h2 {
      margin: 0;
      font-size: 1.1em;
    }
    .close-button {
      border: 1px solid var(--metre-line-strong);
      background: var(--metre-surface);
      color: inherit;
      border-radius: 4px;
      padding: 4px 10px;
      cursor: pointer;
      transition: border-color 160ms ease;
    }
    .close-button:hover {
      border-color: var(--metre-accent);
    }
    .group {
      margin-bottom: 16px;
    }
    .group:last-child {
      margin-bottom: 0;
    }
    .group-title {
      margin: 0 0 8px;
      font-size: 0.9em;
      color: var(--metre-muted);
    }
    .entry-list {
      list-style: none;
      margin: 0;
      padding: 0;
    }
    .entry {
      display: flex;
      align-items: baseline;
      justify-content: space-between;
      gap: 12px;
      padding: 4px 0;
      border-bottom: 1px solid var(--metre-line);
    }
    .entry:last-child {
      border-bottom: none;
    }
    .description {
      flex: 1;
    }
    .keys {
      display: flex;
      gap: 4px;
      flex-wrap: wrap;
      flex-shrink: 0;
    }
    kbd {
      font-family: var(--metre-mono);
      font-size: 0.85em;
      border: 1px solid var(--metre-line-strong);
      border-radius: 4px;
      padding: 1px 6px;
      background: var(--metre-sidebar);
      color: inherit;
    }
  `;

  private requestClose(): void {
    this.dispatchEvent(
      new CustomEvent("close-requested", { bubbles: true, composed: true }),
    );
  }

  private handleBackdropClick(event: MouseEvent): void {
    if (event.target === event.currentTarget) {
      this.requestClose();
    }
  }

  private renderGroup(group: ShortcutGroup): TemplateResult {
    const platform = detectShortcutPlatform(this.platformOrUserAgent);
    return html`
      <div class="group">
        <h3 class="group-title">${group.title}</h3>
        <ul class="entry-list">
          ${group.entries.map(
            (entry) => html`
              <li class="entry">
                <span class="description">${entry.description}</span>
                <span class="keys">
                  ${formatShortcutKeys(entry.keys, platform).map(
                    (key) => html`<kbd>${key}</kbd>`,
                  )}
                </span>
              </li>
            `,
          )}
        </ul>
      </div>
    `;
  }

  override render(): TemplateResult | typeof nothing {
    if (!this.open) {
      return nothing;
    }
    return html`
      <div class="backdrop" @click=${(event: MouseEvent) => this.handleBackdropClick(event)}>
        <div class="dialog" role="dialog" aria-modal="true" aria-label="快捷键一览">
          <div class="header">
            <h2>快捷键一览</h2>
            <button
              type="button"
              class="close-button"
              aria-label="关闭"
              @click=${() => this.requestClose()}
            >
              关闭
            </button>
          </div>
          ${this.groups.map((group) => this.renderGroup(group))}
        </div>
      </div>
    `;
  }
}

declare global {
  interface HTMLElementTagNameMap {
    "metre-shortcuts-help": MetreShortcutsHelp;
  }
}
