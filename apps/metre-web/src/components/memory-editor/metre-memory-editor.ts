// Thin Lit view for the project-memory list's inline-edit affordance (K8-3-FRONTEND-DESIGN.md
// §3.4 table B row 5). All decision logic lives in `./memory-editor-state.js`; this component
// only renders that model, forwards keydown events through `handleMemoryEditKeydown`, and
// restores focus to the editing trigger on cancel or submit -- it does not call the gateway
// itself. A successful commit is surfaced as a `memory-edit-committed` CustomEvent; the host
// is responsible for persisting it (e.g. via `pinkie.metre.memory` action: 'edit') and for
// re-supplying `items` once that round-trips, matching the strict directory-isolation rule
// (not wired into `metre-app.ts`, `a11y/`, `panes/`, or the legacy Control UI here).
//
// Scope note: this file and its sibling state module + tests are the full extent of this PR.

import { LitElement, css, html, nothing, type TemplateResult } from "lit";
import { customElement, property, state } from "lit/decorators.js";
import { repeat } from "lit/directives/repeat.js";
import { deepActiveElement } from "../../a11y/keyboard-guard.js";
import {
  INITIAL_MEMORY_EDIT_STATE,
  cancelMemoryEdit,
  commitMemoryEdit,
  handleMemoryEditKeydown,
  isMemoryEditImeEvent,
  startMemoryEdit,
  updateMemoryDraft,
  type MemoryEditKeyEvent,
  type MemoryEditState,
  type MemoryItem,
} from "./memory-editor-state.js";

export interface MemoryEditCommittedEventDetail {
  readonly id: string;
  readonly text: string;
}

/**
 * CSS selector for the "编辑" trigger button of a given memory item id, used both to render
 * the button and to resolve where focus returns to after Escape cancels an edit. Pure and
 * DOM-free so the focus-return contract stays unit-testable without a DOM environment.
 */
export function memoryEditTriggerSelector(id: string): string {
  return `[data-memory-edit-trigger=${JSON.stringify(id)}]`;
}

@customElement("metre-memory-editor")
export class MetreMemoryEditor extends LitElement {
  @property({ attribute: false }) items: readonly MemoryItem[] = [];

  @state() private editState: MemoryEditState = INITIAL_MEMORY_EDIT_STATE;

  static override styles = css`
    :host {
      display: block;
      font-family: var(--metre-sans);
    }
    ul {
      list-style: none;
      margin: 0;
      padding: 12px;
      display: flex;
      flex-direction: column;
      gap: 8px;
      border: 1px solid var(--metre-line);
      border-radius: 12px;
      background: var(--metre-card);
    }
    li {
      display: flex;
      align-items: center;
      gap: 8px;
      padding: 4px 0;
    }
    .text {
      flex: 1;
      color: var(--metre-text);
    }
    .edit-input {
      flex: 1;
      font: inherit;
      color: var(--metre-text);
      background: var(--metre-surface);
      border: 1px solid var(--metre-line);
      border-radius: 8px;
      padding: 6px 10px;
      transition: border-color var(--motion-fast, 160ms) ease, box-shadow var(--motion-fast, 160ms) ease;
    }
    .edit-input:focus-visible {
      outline: none;
      border-color: var(--metre-accent);
      box-shadow: 0 0 0 2px var(--metre-accent-soft);
    }
    .trigger {
      border: 1px solid var(--metre-line);
      background: var(--metre-card);
      border-radius: 999px;
      padding: 4px 12px;
      cursor: pointer;
      font-size: 0.85em;
      color: var(--metre-muted);
      transition: border-color var(--motion-fast, 160ms) ease, color var(--motion-fast, 160ms) ease;
    }
    .trigger:hover {
      border-color: var(--metre-accent);
      color: var(--metre-accent);
    }
    .empty {
      color: var(--metre-muted);
      font-size: 0.9em;
    }
  `;

  protected override willUpdate(): void {
    const id = this.editState.editingId;
    if (id !== null && !this.items.some((item) => item.id === id)) {
      this.editState = cancelMemoryEdit(this.editState);
    }
  }

  private startEdit(item: MemoryItem): void {
    const origin = deepActiveElement(this.ownerDocument);
    // The Edit button stays visible during editing. Re-entering the same row
    // should resume its draft, not seed it again from the last saved text.
    if (this.editState.editingId !== item.id) {
      this.editState = startMemoryEdit(item);
    }
    void this.updateComplete.then(() => {
      if (this.isConnected && this.editState.editingId === item.id && deepActiveElement(this.ownerDocument) === origin) {
        this.renderRoot.querySelector<HTMLInputElement>(".edit-input")?.focus();
      }
    });
  }

  private focusEditTrigger(id: string): void {
    const trigger = this.renderRoot.querySelector<HTMLElement>(memoryEditTriggerSelector(id));
    trigger?.focus();
  }

  private handleInput(value: string): void {
    this.editState = updateMemoryDraft(this.editState, value);
  }

  // Enter moves focus between the trigger and input. Auto-repeat must not
  // activate the newly focused control before the user releases the key.
  private guardRepeatedEnter(event: KeyboardEvent): void {
    if (event.key === "Enter" && event.repeat && !isMemoryEditImeEvent(event)) {
      event.preventDefault();
      event.stopPropagation();
    }
  }

  private handleKeydown(event: KeyboardEvent): void {
    this.guardRepeatedEnter(event);
    if (event.defaultPrevented) {
      return;
    }
    const keyEvent: MemoryEditKeyEvent = {
      key: event.key,
      isComposing: event.isComposing,
      keyCode: event.keyCode,
    };
    const outcome = handleMemoryEditKeydown(this.editState, keyEvent);
    if (!outcome.handled) {
      // Not editing, or an IME composition: let the event fall through untouched so the
      // enclosing panel's own Escape-closes-everything handler (or the IME) keeps working.
      return;
    }
    // Editing: this layer owns the event. Never let it reach the outer panel's Escape
    // handler -- that is exactly the dead-code bug this module fixes.
    event.stopPropagation();
    event.preventDefault();
    if (outcome.action === "cancel") {
      this.editState = outcome.nextState;
      // The trigger is still mounted. Avoid a deferred focus change after Escape.
      if (this.shadowRoot?.activeElement === event.target) {
        this.focusEditTrigger(outcome.editedId);
      }
      return;
    }
    // action === "commit"
    if (!outcome.result.ok) {
      // Empty draft: mirror the legacy behavior of silently staying in edit mode rather
      // than saving a blank memory or exiting without feedback.
      return;
    }
    // The host may have removed the row before Lit renders the new list.
    const { id } = outcome.result;
    if (!this.items.some((item) => item.id === id)) {
      this.editState = cancelMemoryEdit(this.editState);
      return;
    }
    this.editState = outcome.result.nextState;
    // The Edit button is already present. Move focus before Lit removes the
    // focused input and before the host can deliberately choose another target.
    if (this.shadowRoot?.activeElement === event.target) {
      this.focusEditTrigger(id);
    }
    this.dispatchEvent(
      new CustomEvent<MemoryEditCommittedEventDetail>("memory-edit-committed", {
        detail: { id, text: outcome.result.text },
        bubbles: true,
        composed: true,
      }),
    );
  }

  private renderItem(item: MemoryItem): TemplateResult {
    const isEditing = this.editState.editingId === item.id;
    return html`
      <li>
        <b>${item.categoryName}</b>
        ${isEditing
          ? html`
              <input
                class="edit-input"
                type="text"
                maxlength="400"
                .value=${this.editState.draft}
                aria-label="编辑项目记忆"
                data-metre-local-escape
                @input=${(event: InputEvent) => this.handleInput((event.target as HTMLInputElement).value)}
                @keydown=${(event: KeyboardEvent) => this.handleKeydown(event)}
              />
            `
          : html`<span class="text">${item.text}</span>`}
        <button
          type="button"
          class="trigger"
          data-memory-edit-trigger=${item.id}
          @keydown=${this.guardRepeatedEnter}
          @click=${() => this.startEdit(item)}
        >
          编辑
        </button>
      </li>
    `;
  }

  override render(): TemplateResult | typeof nothing {
    if (this.items.length === 0) {
      return html`<p class="empty">暂无记忆</p>`;
    }
    return html`
      <ul>
        ${repeat(this.items, (item) => item.id, (item) => this.renderItem(item))}
      </ul>
    `;
  }
}

// Re-exported for callers that need to build/tear down state outside the component (e.g. a
// parent that resets the editor when the underlying session changes).
export { cancelMemoryEdit, commitMemoryEdit };

declare global {
  interface HTMLElementTagNameMap {
    "metre-memory-editor": MetreMemoryEditor;
  }
}
