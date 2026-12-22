// Thin Lit dialog for the global command palette (Cmd/Ctrl+K entry point,
// K8-3-FRONTEND-DESIGN.md components/search/). Wraps the pure fuzzy-matching
// and selection-index math already in `./command-palette.ts` (and reused
// as-is, unmodified) behind an accessible combobox dialog: a search input
// plus a ranked results list, with Chinese command titles, a per-entry
// category badge (derived from `kind`), an optional shortcut-keys badge,
// cyclic keyboard navigation, and a gentle empty state. This component only
// renders the model it is given and forwards every user intent as a
// `CustomEvent` -- it never talks to the gateway or owns any session state,
// same split as `metre-shortcuts-help.ts` / `shortcuts-help-controller.ts`.
//
// Scope note: this file and its test are the full extent of this PR. It is
// intentionally not wired into `metre-app.ts`, `main.ts`, or any other K8-3
// surface -- that integration lands with later K8-3 work.

import { LitElement, css, html, nothing, type PropertyValues, type TemplateResult } from "lit";
import { customElement, property, state } from "lit/decorators.js";
import { DialogFocusReturn } from "../../a11y/dialog-focus-return.js";
import { isImeEvent } from "../../a11y/shortcut-router.js";
import {
  rankCommandPaletteCandidates,
  stepPaletteSelection,
  type CommandPaletteCandidate,
  type CommandPaletteKind,
  type CommandPaletteResult,
} from "./command-palette.js";

/**
 * View-level candidate: the pure `CommandPaletteCandidate` plus an optional
 * shortcut-keys badge. The category badge itself is not a separate field --
 * it is derived from `kind` via `KIND_CATEGORY_LABEL` below, so every
 * candidate always shows one without the caller having to supply Chinese
 * copy per item.
 */
export interface MetreCommandPaletteCandidate extends CommandPaletteCandidate {
  /** Optional keyboard-shortcut glyphs shown as a badge, e.g. ["Ctrl", "K"]. */
  readonly shortcutKeys?: readonly string[];
}

export interface CommandRunEventDetail {
  readonly commandId: string;
}

const KIND_CATEGORY_LABEL: Readonly<Record<CommandPaletteKind, string>> = {
  session: "会话",
  action: "操作",
};

@customElement("metre-command-palette")
export class MetreCommandPalette extends LitElement {
  /** Controls dialog visibility; renders nothing when false. */
  @property({ type: Boolean }) open = false;

  private readonly dialogFocus = new DialogFocusReturn(this);

  /** Full candidate list to search over; re-ranked locally against the query. */
  @property({ attribute: false }) candidates: readonly MetreCommandPaletteCandidate[] = [];

  @state() private query = "";
  @state() private selectedId: string | null = null;
  private revealPending = false;
  private lastMouse: { x: number; y: number } | null = null;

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
      align-items: flex-start;
      justify-content: center;
      padding-top: 12vh;
      z-index: 1000;
    }
    .dialog {
      display: flex;
      flex-direction: column;
      width: min(560px, 90vw);
      max-height: 70vh;
      background: var(--metre-card);
      border: 1px solid var(--metre-line);
      border-radius: 16px;
      box-shadow: 0 22px 56px rgba(27, 26, 24, 0.18);
      padding: 10px;
      font-family: var(--metre-sans);
      color: var(--metre-text);
      overflow: hidden;
    }
    .palette-input {
      box-sizing: border-box;
      width: 100%;
      border: 1px solid var(--metre-line);
      border-radius: 10px;
      background: var(--metre-sidebar);
      color: var(--metre-text);
      font: inherit;
      font-size: 1em;
      padding: 10px 12px;
      flex-shrink: 0;
    }
    .palette-input::placeholder {
      color: var(--metre-muted);
    }
    .palette-input:focus-visible {
      outline: 2px solid var(--metre-accent);
      outline-offset: 1px;
    }
    .result-list {
      list-style: none;
      margin: 8px 0 0;
      padding: 8px 0 0;
      border-top: 1px solid var(--metre-line);
      overflow-y: auto;
      min-height: 0;
    }
    .result-item {
      display: flex;
      align-items: center;
      gap: 8px;
      padding: 8px 10px;
      border-radius: 8px;
      cursor: pointer;
    }
    .result-item.selected {
      background: var(--metre-accent-soft);
      box-shadow: inset 2px 0 0 var(--metre-accent);
      color: var(--metre-accent);
    }
    .result-item:hover:not(.selected) {
      background: var(--metre-sidebar-hover);
    }
    .label {
      flex: 1 1 auto;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    .category-badge {
      flex-shrink: 0;
      font-size: 0.75em;
      color: var(--metre-muted);
      border: 1px solid var(--metre-line);
      border-radius: 999px;
      padding: 1px 8px;
      background: var(--metre-sidebar);
    }
    .shortcut-badge {
      display: flex;
      gap: 4px;
      flex-shrink: 0;
    }
    .shortcut-badge kbd {
      font-family: var(--metre-mono);
      font-size: 0.75em;
      border: 1px solid var(--metre-line);
      border-radius: 6px;
      padding: 1px 6px;
      background: var(--metre-sidebar);
      color: var(--metre-text);
    }
    .empty-state {
      padding: 16px 10px;
      text-align: center;
      color: var(--metre-muted);
      font-size: 0.9em;
    }
    @media (prefers-reduced-motion: no-preference) {
      .result-item {
        transition: background-color var(--motion-fast, 120ms) ease;
      }
    }
  `;

  protected override willUpdate(changed: PropertyValues<this>): void {
    if (!this.open) {
      return;
    }
    if (!changed.has("open")) {
      // A refreshed session list can insert, remove or rename the selected result.
      // A vanished choice must not silently turn into its neighbor.
      if (changed.has("candidates") && this.selectedId !== null && this.selectedIndex(this.results()) === null) {
        this.selectedId = null;
      }
      return;
    }
    // Reset synchronously in willUpdate (before render), not updated(): a
    // requestUpdate() triggered from updated() schedules a *separate* update
    // pass that a caller's single `await el.updateComplete` does not wait
    // for, so the dialog would render one frame behind (stale selection,
    // leftover query) on every open.
    this.lastMouse = null;
    this.query = "";
    this.selectedId = this.candidates[0]?.id ?? null;
  }

  protected override updated(changed: PropertyValues<this>): void {
    if (changed.has("open") && this.open) {
      this.dialogFocus.opened(this.renderRoot.querySelector<HTMLInputElement>(".palette-input"));
    }
    // Follow keyboard navigation and typing, not a pointer hover or a background refresh.
    if (!this.revealPending) {
      return;
    }
    this.revealPending = false;
    const list = this.renderRoot.querySelector<HTMLElement>(".result-list");
    const row = list?.querySelector<HTMLElement>('[aria-selected="true"]');
    if (!list || !row || !list.clientHeight) {
      return;
    }
    // Adjust only the list, never the underlying page or the combobox focus.
    const top = list.getBoundingClientRect().top + list.clientTop;
    const rect = row.getBoundingClientRect();
    const start = rect.top - top;
    const end = rect.bottom - (top + list.clientHeight);
    if (start > 0 && end > 0) {
      list.scrollTop += Math.ceil(Math.min(start, end));
    } else if (start < 0 && end < 0) {
      list.scrollTop += Math.floor(Math.max(start, end));
    }
  }

  private results(): readonly CommandPaletteResult[] {
    return rankCommandPaletteCandidates(this.candidates, this.query);
  }

  private selectedIndex(results: readonly CommandPaletteResult[]): number | null {
    const index = results.findIndex(({ candidate }) => candidate.id === this.selectedId);
    return index < 0 ? null : index;
  }

  private dispatchRun(commandId: string): void {
    // The previous option can still receive a click until Lit patches the list.
    if (!this.open || !this.results().some(({ candidate }) => candidate.id === commandId)) {
      return;
    }
    this.dispatchEvent(
      new CustomEvent<CommandRunEventDetail>("metre-command-run", {
        detail: { commandId },
        bubbles: true,
        composed: true,
      }),
    );
  }

  private dispatchClose(): void {
    this.dispatchEvent(new CustomEvent<void>("metre-command-close", { bubbles: true, composed: true }));
    this.dialogFocus.restoreAfterDismiss();
  }

  private selectAndReveal(id: string | null): void {
    this.selectedId = id;
    this.revealPending = id !== null;
    // Replacing selected text can leave both the query and result ID unchanged.
    if (this.revealPending) {
      this.requestUpdate();
    }
  }

  private handleInput(event: InputEvent): void {
    this.query = (event.target as HTMLInputElement).value;
    this.selectAndReveal(this.results()[0]?.candidate.id ?? null);
  }

  private handleKeydown(event: KeyboardEvent): void {
    if (isImeEvent(event)) {
      return;
    }
    // Options use aria-activedescendant; the combobox is this modal's only tab stop.
    if (event.key === "Tab" && !event.ctrlKey && !event.metaKey && !event.altKey) {
      event.preventDefault();
      return;
    }
    if (event.key === "Escape") {
      if (event.defaultPrevented) {
        this.dialogFocus.restoreAfterDismiss();
        return;
      }
      event.preventDefault();
      this.dispatchClose();
      return;
    }
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const results = this.results();
      const index = stepPaletteSelection(
        results.length,
        this.selectedIndex(results),
        event.key === "ArrowDown" ? "next" : "previous",
      );
      this.selectAndReveal(index === null ? null : results[index]!.candidate.id);
      return;
    }
    if (event.key === "Enter" && !event.defaultPrevented) {
      event.preventDefault();
      if (event.repeat) {
        return;
      }
      const results = this.results();
      const index = this.selectedIndex(results);
      if (index !== null) {
        this.dispatchRun(results[index]!.candidate.id);
      }
    }
  }

  private handleDialogSurfaceClick(event: MouseEvent): void {
    // A click on empty dialog chrome can leave focus on the page behind it.
    // Only repair those surfaces, so input caret placement and option actions keep their focus.
    const target = event.target;
    if (target instanceof Element && target.matches(".dialog, .result-list, .empty-state")) {
      this.renderRoot.querySelector<HTMLInputElement>(".palette-input")?.focus({ preventScroll: true });
    }
  }

  private handleBackdropClick(event: MouseEvent): void {
    if (event.target === event.currentTarget) {
      this.dispatchClose();
    }
  }

  private optionId(index: number): string {
    return `metre-command-option-${index}`;
  }

  private renderResults(results: readonly CommandPaletteResult[], selectedIndex: number | null): TemplateResult {
    if (results.length === 0) {
      return html`<div class="empty-state" role="status" aria-live="polite">没有匹配的命令</div>`;
    }
    return html`
      <ul class="result-list" role="listbox" id="metre-command-listbox" aria-label="命令结果">
        ${results.map((result, index) => {
          const selected = index === selectedIndex;
          const candidate = result.candidate as MetreCommandPaletteCandidate;
          return html`
            <li
              id=${this.optionId(index)}
              role="option"
              aria-selected=${selected}
              class="result-item ${selected ? "selected" : ""}"
              @click=${() => this.dispatchRun(candidate.id)}
              @mousemove=${(event: MouseEvent) => {
                // Scrolling rows under a stationary pointer fires mouseenter, and
                // WebKit may even synthesize mousemove at the same coordinates.
                const { clientX: x, clientY: y } = event;
                if (this.lastMouse?.x === x && this.lastMouse.y === y) {
                  return;
                }
                this.lastMouse = { x, y };
                this.selectedId = candidate.id;
              }}
            >
              <span class="label">${candidate.label}</span>
              <span class="category-badge">${KIND_CATEGORY_LABEL[candidate.kind]}</span>
              ${candidate.shortcutKeys && candidate.shortcutKeys.length > 0
                ? html`<span class="shortcut-badge"
                    >${candidate.shortcutKeys.map((key) => html`<kbd>${key}</kbd>`)}</span
                  >`
                : nothing}
            </li>
          `;
        })}
      </ul>
    `;
  }

  override render(): TemplateResult | typeof nothing {
    if (!this.open) {
      return nothing;
    }
    const results = this.results();
    const index = this.selectedIndex(results);
    const activeId = index !== null ? this.optionId(index) : undefined;
    return html`
      <div
        class="backdrop"
        @mouseenter=${(event: MouseEvent) => {
          // The palette may open under a pointer that has not moved yet.
          this.lastMouse = { x: event.clientX, y: event.clientY };
        }}
        @click=${(event: MouseEvent) => this.handleBackdropClick(event)}
      >
        <div
          class="dialog"
          role="dialog"
          aria-modal="true"
          aria-label="命令面板"
          @click=${this.handleDialogSurfaceClick}
        >
          <input
            type="text"
            class="palette-input"
            role="combobox"
            aria-expanded="true"
            aria-controls="metre-command-listbox"
            aria-autocomplete="list"
            aria-activedescendant=${activeId ?? nothing}
            placeholder="输入以搜索命令…"
            .value=${this.query}
            @input=${(event: InputEvent) => this.handleInput(event)}
            @keydown=${(event: KeyboardEvent) => this.handleKeydown(event)}
          />
          ${this.renderResults(results, index)}
        </div>
      </div>
    `;
  }
}

declare global {
  interface HTMLElementTagNameMap {
    "metre-command-palette": MetreCommandPalette;
  }
}
