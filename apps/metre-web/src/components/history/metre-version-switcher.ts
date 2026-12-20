// Turn version switcher (K8-3-FRONTEND-DESIGN.md §3.3 L250: "采纳后无缝刷新历史版本
// 切换器"): a thin strip below a turn that steps through every retried/compared
// version it has accumulated and lets the user adopt one as the answer. All decision
// logic lives in `../../state/turn-version-store.ts`; this component only renders the
// model and forwards user intent as events, so it stays a thin, declarative view and
// the branching stays unit-testable without a DOM.
//
// Scope note: this file and its sibling state module are the full extent of this PR.
// It is intentionally not wired into `metre-app.ts` or any other K8-3 surface --
// that integration lands with the PR-4 pane work once the thread-store projection
// it will read from (PR-2) is in place.

import { LitElement, css, html, nothing, type TemplateResult } from "lit";
import { customElement, property } from "lit/decorators.js";
import { isImeEvent } from "../../a11y/shortcut-router.js";
import {
  adoptVersion,
  currentVersion,
  formatVersionLabel,
  goToNextVersion,
  goToPreviousVersion,
  goToVersion,
  hasNextVersion,
  hasPreviousVersion,
  isAdopted,
  type TurnVersionModel,
} from "../../state/turn-version-store.js";

export interface VersionNavigatedEventDetail {
  readonly model: TurnVersionModel;
}

export interface VersionAdoptedEventDetail {
  readonly model: TurnVersionModel;
  readonly versionId: string;
}

const STATUS_LABEL: Readonly<Record<TurnVersionModel["versions"][number]["status"], string>> = {
  streaming: "正在生成…",
  complete: "已完成",
  error: "出错",
};

@customElement("metre-version-switcher")
export class MetreVersionSwitcher extends LitElement {
  @property({ attribute: false }) model: TurnVersionModel = {
    versions: [{ id: "v1", text: "", status: "complete", isDraft: true, createdAt: 0 }],
    currentIndex: 0,
    adoptedId: null,
  };

  static override styles = css`
    :host {
      display: block;
    }
    .switcher {
      display: flex;
      align-items: center;
      gap: 8px;
      padding: 4px 0;
      font-family: var(--metre-serif);
    }
    .step {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      border: 1px solid var(--metre-line);
      background: var(--metre-card);
      border-radius: 999px;
      width: 24px;
      height: 24px;
      line-height: 1;
      cursor: pointer;
      transition: background var(--motion-fast, 160ms) ease, border-color var(--motion-fast, 160ms) ease;
    }
    .step:disabled {
      cursor: not-allowed;
      color: var(--metre-muted);
      opacity: 0.6;
    }
    .step:not(:disabled):hover {
      background: var(--metre-sidebar-hover);
      border-color: var(--metre-accent);
    }
    .label {
      font-size: 0.85em;
      color: var(--metre-muted);
      min-width: 3.5em;
      text-align: center;
    }
    .status {
      font-size: 0.85em;
      color: var(--metre-muted);
    }
    .status[data-status="error"] {
      color: var(--metre-danger);
    }
    .adopt {
      margin-left: auto;
      border: 1px solid var(--metre-line);
      background: var(--metre-card);
      border-radius: 999px;
      padding: 4px 14px;
      cursor: pointer;
      transition: background var(--motion-fast, 160ms) ease, border-color var(--motion-fast, 160ms) ease,
        color var(--motion-fast, 160ms) ease;
    }
    .adopt:disabled {
      cursor: not-allowed;
      color: var(--metre-muted);
      opacity: 0.6;
    }
    .adopt:not(:disabled):hover {
      background: var(--metre-sidebar-hover);
      border-color: var(--metre-accent);
    }
    .adopt[data-adopted="true"] {
      color: var(--metre-accent);
      border-color: var(--metre-accent);
      background: var(--metre-accent-soft);
    }
    .announce {
      position: absolute;
      width: 1px;
      height: 1px;
      overflow: hidden;
      clip: rect(0, 0, 0, 0);
    }
  `;

  protected override willUpdate(): void {
    const active = this.shadowRoot?.activeElement;
    if (!(active instanceof HTMLButtonElement)) {
      return;
    }
    const version = currentVersion(this.model);
    // Move before the patch: disabling or removing the button can blur it.
    if (
      (active.matches(".previous") && !hasPreviousVersion(this.model)) ||
      (active.matches(".next") && !hasNextVersion(this.model)) ||
      (active.matches(".adopt") && (version.status !== "complete" || isAdopted(this.model, version.id)))
    ) {
      active.closest<HTMLElement>(".switcher")?.focus({ preventScroll: true });
    }
  }

  private emitNavigated(model: TurnVersionModel): void {
    this.model = model;
    this.dispatchEvent(
      new CustomEvent<VersionNavigatedEventDetail>("version-navigated", {
        detail: { model },
        bubbles: true,
        composed: true,
      }),
    );
  }

  private handlePrevious(): void {
    if (!hasPreviousVersion(this.model)) {
      return;
    }
    this.emitNavigated(goToPreviousVersion(this.model));
  }

  private handleNext(): void {
    if (!hasNextVersion(this.model)) {
      return;
    }
    this.emitNavigated(goToNextVersion(this.model));
  }

  private handleAdopt(renderedId: string): void {
    const version = currentVersion(this.model);
    if (version.id !== renderedId) {
      return;
    }
    const next = adoptVersion(this.model, version.id);
    if (next === this.model) {
      return;
    }
    this.model = next;
    this.dispatchEvent(
      new CustomEvent<VersionAdoptedEventDetail>("version-adopted", {
        detail: { model: next, versionId: version.id },
        bubbles: true,
        composed: true,
      }),
    );
  }

  private handleKeydown(event: KeyboardEvent): void {
    if (event.defaultPrevented || event.altKey || event.metaKey || event.ctrlKey || isImeEvent(event)) {
      return;
    }
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") {
      return;
    }
    event.preventDefault();
    if (event.key === "ArrowLeft") {
      this.handlePrevious();
    } else {
      this.handleNext();
    }
  }

  /** Jumps directly to a version by id, e.g. from an external version-dot list. A no-op for an unknown id. */
  jumpTo(id: string): void {
    const next = goToVersion(this.model, id);
    if (next === this.model) {
      return;
    }
    this.emitNavigated(next);
  }

  override render(): TemplateResult {
    const version = currentVersion(this.model);
    const adopted = isAdopted(this.model, version.id);
    const canAdopt = version.status === "complete" && !adopted;
    return html`
      <div
        class="switcher"
        role="group"
        tabindex="-1"
        aria-label="历史版本切换"
        @keydown=${(event: KeyboardEvent) => this.handleKeydown(event)}
      >
        <button
          type="button"
          class="step previous"
          aria-label="上一版"
          ?disabled=${!hasPreviousVersion(this.model)}
          @click=${() => this.handlePrevious()}
        >
          ‹
        </button>
        <span class="label">${formatVersionLabel(this.model)}</span>
        <button
          type="button"
          class="step next"
          aria-label="下一版"
          ?disabled=${!hasNextVersion(this.model)}
          @click=${() => this.handleNext()}
        >
          ›
        </button>
        <span class="status" data-status=${version.status}>${STATUS_LABEL[version.status]}</span>
        ${adopted
          ? html`<span class="adopt" data-adopted="true">已采纳此版</span>`
          : html`<button
              type="button"
              class="adopt"
              data-adopted="false"
              ?disabled=${!canAdopt}
              @click=${() => this.handleAdopt(version.id)}
            >
              采纳此版
            </button>`}
        <span class="announce" aria-live="polite">${formatVersionLabel(this.model)}</span>
      </div>
      ${nothing}
    `;
  }
}

declare global {
  interface HTMLElementTagNameMap {
    "metre-version-switcher": MetreVersionSwitcher;
  }
}
