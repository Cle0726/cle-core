// Side-by-side answer-compare view (K8-3-FRONTEND-DESIGN.md §4 PR-4, §5.3
// scenario 9 `mw-side-by-side`): two streaming columns plus a bottom action
// bar (「留下这一边」 × 2 + 「都不留」) that only enables once both sides are
// terminal. All decision logic lives in `../../state/compare-state.ts`; this
// component only renders the model and forwards user intent as events, so it
// stays a thin, declarative view and the branching stays unit-testable
// without a DOM.
//
// Scope note: this file and its sibling state module are the full extent of
// this PR. It is intentionally not wired into `metre-app.ts` or any other
// K8-3 surface — that integration lands with the PR-4 pane work once the
// thread-store projection it will read from (PR-2) is in place.

import { LitElement, css, html, nothing, type TemplateResult } from "lit";
import { customElement, property, state } from "lit/decorators.js";
import {
  canDiscardBoth,
  canKeepSide,
  getSide,
  resolveDiscardBoth,
  resolveKeepSide,
  type CompareFocusTarget,
  type CompareModel,
  type CompareResolution,
  type CompareSideId,
  type CompareSideState,
} from "../../state/compare-state.js";

export interface CompareResolvedEventDetail {
  readonly resolution: CompareResolution;
}

const STATUS_LABEL: Readonly<Record<CompareSideState["status"], string>> = {
  streaming: "正在生成…",
  complete: "已完成",
  error: "出错",
};

// Puts a space between Chinese and a Latin/digit edge of the model label
// (「留下 model-alpha 这一边」), but leaves pure-Chinese labels tight
// (「留下甲方这一边」).
function formatKeepSideLabel(label: string): string {
  const lead = /^[A-Za-z0-9]/.test(label) ? " " : "";
  const trail = /[A-Za-z0-9]$/.test(label) ? " " : "";
  return `留下${lead}${label}${trail}这一边`;
}

@customElement("metre-compare")
export class MetreCompare extends LitElement {
  @property({ attribute: false }) model: CompareModel = {
    sides: [
      { id: "a", label: "A", status: "streaming", text: "" },
      { id: "b", label: "B", status: "streaming", text: "" },
    ],
    resolution: null,
  };

  @state() private focusedTarget: CompareFocusTarget | null = null;

  static override styles = css`
    :host {
      display: block;
      font-family: var(--metre-sans);
      color: var(--metre-text);
    }
    .board {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 1px;
      background: var(--metre-line);
      border: 1px solid var(--metre-line);
      border-radius: 12px;
      overflow: hidden;
      box-shadow: 0 1px 2px rgba(27, 26, 24, 0.04);
    }
    .column {
      background: var(--metre-card);
      color: var(--metre-text);
      display: flex;
      flex-direction: column;
      min-height: 160px;
    }
    .column[data-resolved="kept"] {
      background: var(--metre-accent-soft);
      outline: 2px solid var(--metre-accent);
      outline-offset: -2px;
    }
    .column[data-resolved="dropped"] {
      opacity: 0.55;
    }
    .column-head {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      padding: 8px 12px;
      border-bottom: 1px solid var(--metre-line);
      font-family: var(--metre-serif);
      color: var(--metre-text);
    }
    .status {
      font-size: 0.85em;
      color: var(--metre-muted);
    }
    .status[data-status="error"] {
      color: var(--metre-danger);
    }
    .body {
      padding: 12px;
      white-space: pre-wrap;
      overflow: auto;
      flex: 1;
      color: var(--metre-text);
    }
    .error-message {
      color: var(--metre-danger);
      padding: 0 12px 12px;
    }
    .action-bar {
      display: flex;
      gap: 8px;
      padding: 12px 0 0;
    }
    .action-bar button {
      border: 1px solid var(--metre-line);
      background: var(--metre-card);
      color: var(--metre-text);
      border-radius: 999px;
      padding: 6px 14px;
      cursor: pointer;
      transition:
        border-color var(--motion-fast, 160ms) ease,
        background-color var(--motion-fast, 160ms) ease,
        color var(--motion-fast, 160ms) ease;
    }
    .action-bar button:disabled {
      cursor: not-allowed;
      color: var(--metre-muted);
      opacity: 0.6;
    }
    .action-bar button:not(:disabled):hover {
      background: var(--metre-accent-soft);
      border-color: var(--metre-accent);
      color: var(--metre-accent);
    }
    .action-bar button:focus-visible {
      outline: 2px solid var(--metre-accent);
      outline-offset: 2px;
    }
    .action-bar .discard {
      margin-left: auto;
    }
    .resolution-note {
      padding-top: 8px;
      color: var(--metre-muted);
      font-size: 0.9em;
    }
  `;

  private emitResolution(resolution: CompareResolution): void {
    this.dispatchEvent(
      new CustomEvent<CompareResolvedEventDetail>("compare-resolved", {
        detail: { resolution },
        bubbles: true,
        composed: true,
      }),
    );
  }

  private handleKeep(sideId: CompareSideId): void {
    if (!canKeepSide(this.model, sideId)) {
      return;
    }
    this.model = resolveKeepSide(this.model, sideId);
    this.emitResolution({ kind: "keep", sideId });
  }

  private handleDiscardBoth(): void {
    if (!canDiscardBoth(this.model)) {
      return;
    }
    this.model = resolveDiscardBoth(this.model);
    this.emitResolution({ kind: "discard-both" });
  }

  private enabledTargets(): CompareFocusTarget[] {
    const [left, right] = this.model.sides;
    const order: CompareFocusTarget[] = [left.id, right.id, "discard-both"];
    return order.filter((target) =>
      target === "discard-both" ? canDiscardBoth(this.model) : canKeepSide(this.model, target),
    );
  }

  private handleActionBarKeydown(event: KeyboardEvent): void {
    if (event.defaultPrevented || event.isComposing || event.keyCode === 229) {
      return;
    }
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) {
      return;
    }
    const enabled = this.enabledTargets();
    if (enabled.length === 0) {
      return;
    }
    const index = this.focusedTarget ? Math.max(0, enabled.indexOf(this.focusedTarget)) : 0;
    let nextIndex: number;
    switch (event.key) {
      case "ArrowRight":
        nextIndex = (index + 1) % enabled.length;
        break;
      case "ArrowLeft":
        nextIndex = (index + enabled.length - 1) % enabled.length;
        break;
      case "Home":
        nextIndex = 0;
        break;
      case "End":
        nextIndex = enabled.length - 1;
        break;
      default:
        return;
    }
    const next = enabled[nextIndex]!;
    event.preventDefault();
    this.focusedTarget = next;
    this.renderRoot.querySelector<HTMLButtonElement>(`[data-focus-target="${next}"]`)?.focus();
  }

  private renderColumn(side: CompareSideState): TemplateResult {
    const resolution = this.model.resolution;
    const resolvedState =
      resolution === null ? null : resolution.kind === "keep" && resolution.sideId === side.id ? "kept" : "dropped";
    return html`
      <section class="column" data-resolved=${resolvedState ?? nothing} aria-label=${`回复 ${side.label}`}>
        <header class="column-head">
          <span>${side.label}</span>
          <span class="status" data-status=${side.status} aria-live="polite">${STATUS_LABEL[side.status]}</span>
        </header>
        <div class="body">${side.text}</div>
        ${side.status === "error" && side.errorMessage
          ? html`<p class="error-message" role="alert">${side.errorMessage}</p>`
          : nothing}
      </section>
    `;
  }

  private renderResolutionNote(): TemplateResult | typeof nothing {
    const resolution = this.model.resolution;
    if (resolution === null) {
      return nothing;
    }
    if (resolution.kind === "discard-both") {
      return html`<p class="resolution-note" role="status">已选择「都不留」。</p>`;
    }
    const label = getSide(this.model, resolution.sideId).label;
    return html`<p class="resolution-note" role="status">已留下「${label}」这一边。</p>`;
  }

  override render(): TemplateResult {
    const [left, right] = this.model.sides;
    const enabled = this.enabledTargets();
    const tabStop = this.focusedTarget && enabled.includes(this.focusedTarget) ? this.focusedTarget : enabled[0];
    return html`
      <div class="board">${this.renderColumn(left)}${this.renderColumn(right)}</div>
      <div
        class="action-bar"
        role="group"
        aria-label="对比操作"
        @keydown=${(event: KeyboardEvent) => this.handleActionBarKeydown(event)}
      >
        <button
          type="button"
          data-focus-target=${left.id}
          tabindex=${tabStop === left.id ? 0 : -1}
            @focus=${() => {
              this.focusedTarget = left.id;
            }}
          ?disabled=${!enabled.includes(left.id)}
          @click=${() => this.handleKeep(left.id)}
        >
          ${formatKeepSideLabel(left.label)}
        </button>
        <button
          type="button"
          data-focus-target=${right.id}
          tabindex=${tabStop === right.id ? 0 : -1}
            @focus=${() => {
              this.focusedTarget = right.id;
            }}
          ?disabled=${!enabled.includes(right.id)}
          @click=${() => this.handleKeep(right.id)}
        >
          ${formatKeepSideLabel(right.label)}
        </button>
        <button
          type="button"
          class="discard"
          data-focus-target="discard-both"
          tabindex=${tabStop === "discard-both" ? 0 : -1}
            @focus=${() => {
              this.focusedTarget = "discard-both";
            }}
          ?disabled=${!enabled.includes("discard-both")}
          @click=${() => this.handleDiscardBoth()}
        >
          都不留
        </button>
      </div>
      ${this.renderResolutionNote()}
    `;
  }
}

declare global {
  interface HTMLElementTagNameMap {
    "metre-compare": MetreCompare;
  }
}
