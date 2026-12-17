// Thin Lit dialog for the "?" / Ctrl+/ shortcuts cheat sheet
// (K8-3-FRONTEND-DESIGN.md §3.4, rows 7-8). The host owns open state and
// shortcut priority. This view handles initial and return focus on dismissal.
//
// Scope note: wiring this component + its controller into metre-app.ts (or
// any other host surface) is left to that host's own PR, matching the scope
// note already on metre-offline-banner.ts and shortcuts-help-controller.ts.

import { LitElement, css, html, nothing, type PropertyValues, type TemplateResult } from "lit";
import { customElement, property } from "lit/decorators.js";
import { DialogFocusReturn } from "../../a11y/dialog-focus-return.js";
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
  @property({ attribute: false }) pointerOpener: HTMLButtonElement | null = null;

  private readonly dialogFocus = new DialogFocusReturn(this);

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
      background: rgba(27, 26, 24, 0.36);
      backdrop-filter: blur(6px);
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
      background: var(--metre-card);
      border: 1px solid var(--metre-line);
      border-radius: 16px;
      box-shadow: 0 22px 56px rgba(27, 26, 24, 0.18);
      padding: 20px 24px;
      font-family: var(--metre-sans);
      color: var(--metre-text);
    }
    .header {
      display: flex;
      align-items: center;
      justify-content: space-between;
      margin-bottom: 12px;
      padding-bottom: 12px;
      border-bottom: 1px solid var(--metre-line);
    }
    h2 {
      margin: 0;
      font-size: 1.1em;
      font-weight: 600;
    }
    .close-button {
      border: 1px solid var(--metre-line);
      background: var(--metre-sidebar);
      color: inherit;
      border-radius: 999px;
      padding: 4px 12px;
      cursor: pointer;
      transition: background var(--motion-fast, 120ms) ease, border-color var(--motion-fast, 120ms) ease;
    }
    .close-button:hover {
      background: var(--metre-sidebar-hover);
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
      padding: 6px 8px;
      border-radius: 8px;
      border-bottom: 1px solid var(--metre-line);
    }
    .entry:last-child {
      border-bottom: none;
    }
    .entry:hover {
      background: var(--metre-sidebar-hover);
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
      border: 1px solid var(--metre-line);
      border-radius: 6px;
      padding: 1px 6px;
      background: var(--metre-sidebar);
      color: var(--metre-text);
    }
  `;

  protected override updated(changed: PropertyValues<this>): void {
    if (changed.has("open") && this.open) {
      this.dialogFocus.opened(
        this.renderRoot.querySelector<HTMLButtonElement>(".close-button"),
        this.pointerOpener,
      );
    }
  }

  private requestClose(): void {
    this.dispatchEvent(
      new CustomEvent("close-requested", { bubbles: true, composed: true }),
    );
    this.dialogFocus.restoreAfterDismiss();
  }

  private handleDialogClick(event: MouseEvent): void {
    // Clicking static content can blur Close to the body, so the sheet would
    // miss Tab or Escape. Refocusing during text selection clears it in WebKit.
    const doc = this.ownerDocument;
    const active = doc.activeElement;
    if (
      !this.open ||
      event.defaultPrevented ||
      (event.target instanceof Element && event.target.closest("button")) ||
      (active && active !== doc.body && active !== doc.documentElement) ||
      doc.getSelection()?.type === "Range"
    ) {
      return;
    }
    this.renderRoot.querySelector<HTMLButtonElement>(".close-button")?.focus({ preventScroll: true });
  }

  private handleDialogKeydown(event: KeyboardEvent): void {
    if (event.isComposing || event.keyCode === 229) {
      return;
    }
    // Close is both the first and the last tab stop on this static sheet.
    // Keep its native tab cycle inside the modal without owning modified tabs.
    if (event.key === "Tab" && !event.ctrlKey && !event.altKey && !event.metaKey) {
      event.preventDefault();
      // PageDown can scroll the header above the viewport while Close
      // stays focused. Trapping Tab also suppresses the native scroll to it.
      const dialog = event.currentTarget as HTMLElement;
      const close = dialog.querySelector<HTMLButtonElement>(".close-button");
      if (
        dialog.scrollTop > 0 &&
        close &&
        close.getBoundingClientRect().top < dialog.getBoundingClientRect().top + dialog.clientTop
      ) {
        dialog.scrollTop = 0;
      }
      return;
    }
    if (event.key !== "Escape") {
      return;
    }
    if (event.defaultPrevented) {
      // Live-shell capture may already be dismissing this overlay.
      this.dialogFocus.restoreAfterDismiss();
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    this.requestClose();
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
        <div
          class="dialog"
          role="dialog"
          aria-modal="true"
          aria-label="快捷键一览"
          @click=${this.handleDialogClick}
          @keydown=${(event: KeyboardEvent) => this.handleDialogKeydown(event)}
        >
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
