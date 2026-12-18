// Thin Lit view for the slash-command menu (K8-3-FRONTEND-DESIGN.md §3.4
// row 6 「对话辅助层」/「斜杠菜单」). Purely a renderer over
// slash-menu-state.ts: a caller (eventually ShortcutRouter's layer-6
// "assist" handler, PR-4 scope -- see K8-3-FRONTEND-DESIGN.md §4 L291)
// owns the SlashMenuState and the command set, feeds both in as
// properties, and reacts to the `slash-select` event this component
// dispatches. This component does not call the pure reducer itself and
// does not listen for keyboard events -- that routing is explicitly out
// of scope here; it only renders the already-filtered list and turns a
// mouse click into a selection event.

import { LitElement, css, html, type PropertyValues, type TemplateResult } from "lit";
import { customElement, property } from "lit/decorators.js";
import {
  filterSlashCommands,
  resolveHighlightedSlashCommand,
  type SlashCommand,
  type SlashMenuState,
} from "./slash-menu-state.js";

const CLOSED_STATE: SlashMenuState = Object.freeze({ isOpen: false, query: "", highlightedIndex: 0 });

@customElement("metre-slash-menu-view")
export class MetreSlashMenuView extends LitElement {
  @property({ attribute: false }) state: SlashMenuState = CLOSED_STATE;
  @property({ attribute: false }) commands: readonly SlashCommand[] = [];

  static override styles = css`
    :host {
      display: block;
      font-family: var(--metre-sans);
    }
    .menu {
      min-width: 220px;
      max-height: 260px;
      overflow-y: auto;
      box-sizing: border-box;
      border: 1px solid var(--metre-line);
      border-radius: 12px;
      background: var(--metre-card);
      color: var(--metre-text);
      box-shadow: 0 12px 32px rgba(27, 26, 24, 0.14);
      padding: 4px;
    }
    .row {
      display: flex;
      flex-direction: column;
      gap: 2px;
      padding: 6px 10px;
      border-radius: 8px;
      color: var(--metre-text);
      cursor: pointer;
    }
    .row:hover {
      background: var(--metre-sidebar-hover);
    }
    .row.highlighted {
      background: var(--metre-accent-soft);
      box-shadow: inset 2px 0 0 var(--metre-accent);
    }
    .row .label {
      font-family: var(--metre-mono);
      font-size: 13px;
      color: var(--metre-text);
    }
    .row.highlighted .label {
      color: var(--metre-accent);
    }
    .row .hint {
      font-size: 12px;
      color: var(--metre-muted);
    }
    .empty {
      padding: 10px;
      font-size: 13px;
      color: var(--metre-muted);
    }
  `;

  protected override updated(changed: PropertyValues<this>): void {
    if (!this.state.isOpen || (!changed.has("state") && !changed.has("commands"))) {
      return;
    }
    const menu = this.renderRoot.querySelector<HTMLElement>(".menu");
    const row = menu?.querySelector<HTMLElement>('[aria-selected="true"]');
    if (!menu || !row || menu.clientHeight === 0) {
      return;
    }
    // Shift only the menu's viewport, not the composer or page. Use the nearest
    // edge, leaving fully visible rows (and tall rows spanning the viewport) alone.
    const top = menu.getBoundingClientRect().top + menu.clientTop;
    const bounds = row.getBoundingClientRect();
    const start = bounds.top - top;
    const end = bounds.bottom - (top + menu.clientHeight);
    if (start > 0 && end > 0) {
      menu.scrollTop += Math.min(start, end);
    } else if (start < 0 && end < 0) {
      menu.scrollTop += Math.max(start, end);
    }
  }

  override render(): TemplateResult {
    if (!this.state.isOpen) {
      return html``;
    }
    const visible = filterSlashCommands(this.commands, this.state.query);
    const highlighted = resolveHighlightedSlashCommand(this.state, visible);
    return html`
      <div class="menu" role="listbox" aria-label="斜杠命令">
        ${visible.length === 0
          ? html`<div class="empty">无匹配命令</div>`
          : visible.map(
              (command) => html`
                <div
                  class=${command.id === highlighted?.id ? "row highlighted" : "row"}
                  role="option"
                  aria-selected=${command.id === highlighted?.id}
                  @mousedown=${(event: MouseEvent) => {
                    if (event.button === 0) {
                      event.preventDefault();
                    }
                  }}
                  @click=${() => this.handleSelect(command)}
                >
                  <span class="label">${command.label}</span>
                  ${command.hint ? html`<span class="hint">${command.hint}</span>` : html``}
                </div>
              `,
            )}
      </div>
    `;
  }

  private handleSelect(command: SlashCommand): void {
    this.dispatchEvent(new CustomEvent("slash-select", { detail: { command }, bubbles: true, composed: true }));
  }
}
