// Thin Lit view for the first-entry onboarding / empty-state card
// (K8-3-FRONTEND-DESIGN.md components/onboarding/): a dismissible card with
// keyboard-navigable Chinese quick-prompt chips and a short capability
// explainer strip. All decision logic lives in the sibling pure modules
// (`onboarding-prefs.ts`, `prompt-chips.ts`, `capability-bar.ts`); this
// component only renders that model, tracks the currently focused chip index
// for roving-tabindex keyboard navigation, and forwards intents as
// `CustomEvent`s so the host decides what a picked prompt or a dismissal
// actually does.
//
// Scope note: this file and its sibling pure modules are the full extent of
// this PR. It is intentionally not wired into `metre-app.ts`, `shell/`, or
// any other K8-3 surface -- that integration lands with later K8-3 work.

import { LitElement, css, html, nothing, type TemplateResult } from "lit";
import { isImeEvent } from "../../a11y/shortcut-router.js";
import { customElement, property, state } from "lit/decorators.js";
import {
  DEFAULT_CAPABILITY_NOTES,
  type CapabilityNote,
} from "./capability-bar.js";
import {
  isChipNavKey,
  nextChipIndex,
  resolveChipPrompt,
  type PromptChip,
} from "./prompt-chips.js";

export interface PromptPickedEventDetail {
  readonly chipId: string;
  readonly prompt: string;
}

@customElement("metre-onboarding-card")
export class MetreOnboardingCard extends LitElement {
  /** Quick-prompt chips to offer; empty hides the chip row entirely. */
  @property({ attribute: false }) chips: readonly PromptChip[] = [];

  /** Capability notes shown under the chip row. Defaults to the canonical set. */
  @property({ attribute: false }) capabilityNotes: readonly CapabilityNote[] = DEFAULT_CAPABILITY_NOTES;

  /** Whether the card is visible at all; the host computes this from `shouldShowOnboardingCard`. */
  @property({ type: Boolean }) visible = true;

  @state() private focusedChipIndex = 0;

  static override styles = css`
    :host {
      display: block;
    }
    .card {
      display: flex;
      flex-direction: column;
      gap: 12px;
      padding: 16px;
      border: 1px solid var(--metre-line);
      border-radius: 16px;
      background: var(--metre-card);
      font-family: var(--metre-sans);
      color: var(--metre-text);
    }
    .card-header {
      display: flex;
      align-items: flex-start;
      justify-content: space-between;
      gap: 12px;
    }
    .card-title {
      margin: 0;
      font-family: var(--metre-serif);
      font-size: 1.05em;
      font-weight: 600;
    }
    .dismiss-button {
      border: 1px solid var(--metre-line);
      background: var(--metre-card);
      color: var(--metre-muted);
      cursor: pointer;
      padding: 4px 12px;
      border-radius: 999px;
      flex-shrink: 0;
      font-size: 0.85em;
      transition: background var(--motion-fast, 160ms) ease, color var(--motion-fast, 160ms) ease,
        border-color var(--motion-fast, 160ms) ease;
    }
    .dismiss-button:hover {
      color: var(--metre-text);
      background: var(--metre-sidebar-hover);
      border-color: var(--metre-accent);
    }
    .chip-row {
      display: flex;
      flex-wrap: wrap;
      gap: 8px;
      list-style: none;
      margin: 0;
      padding: 0;
    }
    .chip {
      border: 1px solid var(--metre-line);
      border-radius: 999px;
      background: var(--metre-accent);
      color: var(--metre-card);
      padding: 6px 14px;
      cursor: pointer;
      font-size: 0.9em;
      transition: opacity var(--motion-fast, 160ms) ease;
    }
    .chip:hover {
      opacity: 0.88;
    }
    .chip:focus-visible {
      outline: 2px solid var(--metre-accent);
      outline-offset: 2px;
    }
    .capability-bar {
      display: flex;
      flex-wrap: wrap;
      gap: 16px;
      list-style: none;
      margin: 0;
      padding: 0;
      font-size: 0.85em;
      color: var(--metre-muted);
    }
    .capability-note-title {
      color: var(--metre-text);
      font-weight: 600;
    }
  `;

  protected override willUpdate(): void {
    if (this.focusedChipIndex >= this.chips.length) {
      this.focusedChipIndex = 0;
    }
  }

  private handleDismissClick(): void {
    this.dispatchEvent(new CustomEvent<void>("onboarding-dismissed", { bubbles: true, composed: true }));
  }

  private handleChipClick(chip: PromptChip, index: number): void {
    this.focusedChipIndex = index;
    const prompt = resolveChipPrompt(this.chips, chip.id) ?? chip.prompt;
    this.dispatchEvent(
      new CustomEvent<PromptPickedEventDetail>("prompt-picked", {
        detail: { chipId: chip.id, prompt },
        bubbles: true,
        composed: true,
      }),
    );
  }

  private handleChipKeydown(event: KeyboardEvent, index: number): void {
    // Enter and Space already activate the focused native button.
    if (event.defaultPrevented || event.altKey || event.metaKey || event.ctrlKey || isImeEvent(event)) {
      return;
    }
    if (!isChipNavKey(event.key)) {
      return;
    }
    event.preventDefault();
    const nextIndex = nextChipIndex(this.chips, index, event.key);
    this.renderRoot.querySelectorAll<HTMLButtonElement>(".chip")[nextIndex]?.focus();
  }

  private renderChipRow(): TemplateResult | typeof nothing {
    if (this.chips.length === 0) {
      return nothing;
    }
    return html`
      <ul class="chip-row" role="listbox" aria-label="快捷提示词">
        ${this.chips.map(
          (chip, index) => html`
            <li role="presentation">
              <button
                type="button"
                class="chip"
                role="option"
                aria-selected=${index === this.focusedChipIndex}
                tabindex=${index === this.focusedChipIndex ? 0 : -1}
                @click=${() => this.handleChipClick(chip, index)}
                @focus=${() => (this.focusedChipIndex = index)}
                @keydown=${(event: KeyboardEvent) => this.handleChipKeydown(event, index)}
              >
                ${chip.label}
              </button>
            </li>
          `,
        )}
      </ul>
    `;
  }

  private renderCapabilityBar(): TemplateResult | typeof nothing {
    if (this.capabilityNotes.length === 0) {
      return nothing;
    }
    return html`
      <ul class="capability-bar">
        ${this.capabilityNotes.map(
          (note) => html`
            <li>
              <span class="capability-note-title">${note.title}</span>
              <span>${note.description}</span>
            </li>
          `,
        )}
      </ul>
    `;
  }

  override render(): TemplateResult | typeof nothing {
    if (!this.visible) {
      return nothing;
    }
    return html`
      <div class="card" role="region" aria-label="快速开始引导">
        <div class="card-header">
          <h2 class="card-title">快速开始</h2>
          <button
            type="button"
            class="dismiss-button"
            aria-label="不再显示"
            @click=${() => this.handleDismissClick()}
          >
            不再显示
          </button>
        </div>
        ${this.renderChipRow()} ${this.renderCapabilityBar()}
      </div>
    `;
  }
}

declare global {
  interface HTMLElementTagNameMap {
    "metre-onboarding-card": MetreOnboardingCard;
  }
}
