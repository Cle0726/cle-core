// In-thread find bar (<metre-find-bar>) for Ctrl/Cmd+F (K8-3 T2 gap fix).
//
// Visual parity with legacy `laolao-metre-find.css` / `laolao-metre-find.js`:
// a compact solid-surface bar in its own row above the
// timeline, containing only the search input, match counter (`n/m` or `无匹配`),
// and prev / next / close icon buttons -- no extra explanatory copy.
// Highlighting uses CSS Custom Highlight API (`::highlight`) via
// `thread-find-engine.ts` without mutating message DOM.

import { LitElement, css, html, nothing, svg, type PropertyValues, type TemplateResult } from "lit";
import { customElement, property, state } from "lit/decorators.js";
import type { MetreTurnItem } from "../thread/metre-turn-item.js";
import { stepMatchIndex, type StepDirection } from "./in-page-search.js";
import {
  MAX_FIND_MATCHES,
  applyThreadHighlights,
  clearThreadHighlights,
  collectThreadRanges,
  findFirstVisibleMatchIndex,
  formatFindCountLabel,
  readSelectedFindSeed,
  revealMatchRange,
} from "./thread-find-engine.js";

export const METRE_FIND_CLOSE_EVENT = "metre-find-close";

export interface MetreFindBarState {
  readonly open: boolean;
  readonly query: string;
  readonly total: number;
  readonly current: number;
  readonly label: string;
}

// The timeline reuses turn elements by position. Snapshot the logical owner while collecting
// ranges; reading the owner of an old Range after a refresh may already identify another turn.
type MatchLocation = { readonly turn: string; readonly occurrence: number };

function locateMatches(ranges: readonly Range[]): (MatchLocation | null)[] {
  const roots = new Map<Node, string | null>();
  const occurrences = new Map<string, number>();
  return ranges.map((range) => {
    const root = range.startContainer.getRootNode();
    let turn = roots.get(root);
    if (turn === undefined) {
      turn = null;
      let node = root;
      while (node instanceof ShadowRoot) {
        const host = node.host;
        if (host.localName === "metre-turn-item") {
          const item = (host as MetreTurnItem).item;
          if (item) {
            turn = JSON.stringify([item.threadId, item.id]);
          }
          break;
        }
        node = host.getRootNode();
      }
      roots.set(root, turn);
    }
    if (turn === null) {
      return null;
    }
    const occurrence = occurrences.get(turn) ?? 0;
    occurrences.set(turn, occurrence + 1);
    return { turn, occurrence };
  });
}

const ICON_PREV = svg`<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 10l4-4 4 4"/></svg>`;
const ICON_NEXT = svg`<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 6l4 4 4-4"/></svg>`;
const ICON_CLOSE = svg`<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4.5 4.5l7 7M11.5 4.5l-7 7"/></svg>`;

@customElement("metre-find-bar")
export class MetreFindBar extends LitElement {
  /** Whether the find bar is currently visible. */
  @property({ type: Boolean, reflect: true }) open = false;

  /** Current UI theme so CSS Custom Highlight literal colors stay synced day/night. */
  @property({ type: String, reflect: true }) theme: "light" | "dark" = "light";

  /** Returns the timeline element whose content should be searched and anchored to. */
  @property({ attribute: false }) scopeResolver: (() => Element | null) | null = null;

  /** Opaque token (e.g. timeline items reference) that triggers a non-destructive refresh. */
  @property({ attribute: false }) refreshKey: unknown = null;

  @state() private query = "";
  @state() private totalMatches = 0;
  @state() private currentIndex = -1;

  private matchScope: Element | null = null;
  private matchRanges: readonly Range[] = [];
  private matchLocations: readonly (MatchLocation | null)[] = [];
  private shadowRoots: readonly ShadowRoot[] = [];
  static override styles = css`
    :host {
      display: none;
    }
    :host([open]) {
      display: flex;
      justify-content: flex-end;
      min-width: 0;
      padding: 8px 16px;
      box-sizing: border-box;
    }
    .find-bar {
      display: flex;
      align-items: center;
      gap: 2px;
      box-sizing: border-box;
      width: min(360px, 100%);
      height: 38px;
      padding: 0 4px 0 10px;
      border: 1px solid var(--metre-line-strong);
      border-radius: 10px;
      background: var(--metre-surface);
      color: var(--metre-text);
      box-shadow: var(
        --metre-pop-shadow,
        0 10px 32px rgba(31, 30, 29, 0.12),
        0 1px 2px rgba(31, 30, 29, 0.06)
      );
      font: 400 13px/20px var(--metre-sans);
    }
    :host([theme="dark"]) .find-bar {
      box-shadow: var(
        --metre-pop-shadow,
        0 12px 36px rgba(0, 0, 0, 0.5),
        0 1px 2px rgba(0, 0, 0, 0.4)
      );
    }
    .find-bar:focus-within {
      border-color: var(--metre-accent);
    }
    .find-input {
      flex: 1 1 auto;
      min-width: 0;
      height: 28px;
      margin: 0;
      padding: 0;
      border: 0;
      outline: none;
      background: transparent;
      color: var(--metre-text);
      font: inherit;
    }
    .find-input::placeholder {
      color: var(--metre-muted);
      opacity: 1;
    }
    .find-count {
      flex: none;
      padding: 0 6px;
      color: var(--metre-muted);
      font-size: 12px;
      white-space: nowrap;
      font-variant-numeric: tabular-nums;
    }
    .find-bar[data-state="none"] .find-count {
      color: var(--metre-danger);
    }
    .find-btn {
      appearance: none;
      flex: none;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      width: 28px;
      height: 28px;
      margin: 0;
      padding: 0;
      border: 0;
      border-radius: 6px;
      background: transparent;
      color: var(--metre-muted);
      cursor: pointer;
    }
    .find-btn:hover:not(:disabled) {
      background: var(--metre-hover, var(--metre-sidebar-hover));
      color: var(--metre-text);
    }
    .find-btn:focus-visible {
      outline: 2px solid var(--metre-accent);
      outline-offset: 1px;
    }
    .find-btn:disabled {
      opacity: 0.4;
      cursor: default;
    }
  `;

  private revealScope: Element | null = null;
  private readonly onCodeLinesRevealed = () => this.refresh();

  private observeCodeLines(scope: Element | null): void {
    if (scope === this.revealScope) {
      return;
    }
    this.revealScope?.removeEventListener("metre-code-lines-revealed", this.onCodeLinesRevealed);
    this.revealScope = scope;
    scope?.addEventListener("metre-code-lines-revealed", this.onCodeLinesRevealed);
  }

  override connectedCallback(): void {
    super.connectedCallback();
    if (this.hasUpdated && this.open) {
      this.observeCodeLines(this.resolveScope());
    }
  }

  override disconnectedCallback(): void {
    this.observeCodeLines(null);
    this.resetMatches();
    super.disconnectedCallback();
  }

  protected override willUpdate(changed: PropertyValues<this>): void {
    if (changed.has("open")) {
      if (this.open) {
        const seed = readSelectedFindSeed();
        if (seed.length > 0) {
          this.query = seed;
        }
      } else {
        this.resetMatches();
      }
    }
  }

  protected override updated(changed: PropertyValues<this>): void {
    this.observeCodeLines(this.open && this.isConnected ? this.resolveScope() : null);
    if (!this.open) {
      return;
    }
    if (changed.has("open")) {
      this.runSearch(true);
      this.focusInput();
      return;
    }
    if (changed.has("theme") && this.matchRanges.length > 0) {
      applyThreadHighlights(this.matchRanges, this.currentIndex, this.shadowRoots, this.theme);
    }
    if (changed.has("refreshKey") || changed.has("scopeResolver")) {
      void this.scheduleRefresh();
    }
  }

  /** Focuses the find input and optionally selects its current text. */
  focusInput(select = true): void {
    const input = this.renderRoot.querySelector<HTMLInputElement>(".find-input");
    if (!input) {
      return;
    }
    input.focus();
    if (select) {
      input.select?.();
    }
  }

  /** Moves to the next or previous match, wrapping at both ends. */
  step(direction: StepDirection): boolean {
    if (!this.open || !this.isConnected) {
      return false;
    }
    const scopeChanged = this.matchScope !== this.resolveScope();
    if (scopeChanged || this.matchRanges.some((range) => range.collapsed || !range.startContainer.isConnected)) {
      this.runSearch(false);
    }
    if (this.matchRanges.length === 0) {
      return false;
    }
    // A different timeline has no current hit to advance past.
    const next = scopeChanged
      ? (direction === "next" ? 0 : this.matchRanges.length - 1)
      : stepMatchIndex(this.matchRanges.length, this.currentIndex >= 0 ? this.currentIndex : null, direction);
    if (next === null) {
      return false;
    }
    this.currentIndex = next;
    applyThreadHighlights(this.matchRanges, this.currentIndex, this.shadowRoots, this.theme);
    revealMatchRange(this.matchRanges[this.currentIndex]);
    return true;
  }

  /** Re-runs search against the latest timeline DOM without resetting the current index. */
  refresh(): void {
    if (!this.open) {
      return;
    }
    this.runSearch(false);
  }

  /** Snapshot of the current search state for diagnostics and tests. */
  getState(): MetreFindBarState {
    const display = formatFindCountLabel(this.totalMatches, this.currentIndex, this.query);
    return {
      open: this.open,
      query: this.query,
      total: this.totalMatches,
      current: this.currentIndex,
      label: display.label,
    };
  }

  override render(): TemplateResult | typeof nothing {
    if (!this.open) {
      return nothing;
    }
    const display = formatFindCountLabel(
      this.totalMatches,
      this.currentIndex,
      this.query,
      MAX_FIND_MATCHES,
    );
    const hasMatches = this.totalMatches > 0;
    const isInvalid = this.query.trim().length > 0 && !hasMatches;
    return html`
      <div
        class="find-bar"
        role="search"
        aria-label="在会话中查找"
        data-state=${display.state}
      >
        <input
          type="text"
          class="find-input"
          placeholder="在会话中查找"
          aria-label="在会话中查找"
          autocomplete="off"
          spellcheck="false"
          aria-invalid=${String(isInvalid)}
          .value=${this.query}
          @input=${this.handleInput}
          @keydown=${this.handleInputKeydown}
        />
        <span class="find-count" role="status" aria-live="polite">${display.label}</span>
        <button
          type="button"
          class="find-btn"
          data-find="prev"
          title="上一条（Shift+Enter）"
          aria-label="上一条（Shift+Enter）"
          ?disabled=${!hasMatches}
          @click=${(event: MouseEvent) => this.handleStepButton("previous", event)}
        >
          ${ICON_PREV}
        </button>
        <button
          type="button"
          class="find-btn"
          data-find="next"
          title="下一条（Enter）"
          aria-label="下一条（Enter）"
          ?disabled=${!hasMatches}
          @click=${(event: MouseEvent) => this.handleStepButton("next", event)}
        >
          ${ICON_NEXT}
        </button>
        <button
          type="button"
          class="find-btn"
          data-find="close"
          title="关闭查找（Esc）"
          aria-label="关闭查找（Esc）"
          @click=${() => this.requestClose()}
        >
          ${ICON_CLOSE}
        </button>
      </div>
    `;
  }

  private readonly handleInput = (event: Event): void => {
    const input = event.target as HTMLInputElement;
    this.query = input.value;
    this.runSearch(true);
  };

  private readonly handleInputKeydown = (event: KeyboardEvent): void => {
    if (event.isComposing || event.keyCode === 229) {
      return;
    }
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      this.requestClose();
      return;
    }
    if (event.key === "Enter") {
      event.preventDefault();
      this.step(event.shiftKey ? "previous" : "next");
    }
  };

  private handleStepButton(direction: StepDirection, event: MouseEvent): void {
    this.step(direction);
    // A focused native button activated by keyboard or AT owns subsequent presses.
    // Pointer navigation still returns to the field to continue typing.
    if (event.detail !== 0 || this.shadowRoot?.activeElement !== event.currentTarget) {
      this.focusInput(false);
    }
  }

  private requestClose(): void {
    this.dispatchEvent(
      new CustomEvent<void>(METRE_FIND_CLOSE_EVENT, { bubbles: true, composed: true }),
    );
  }

  private resolveScope(): Element | null {
    return this.scopeResolver?.() ?? null;
  }

  private runSearch(fresh: boolean): void {
    const scope = this.resolveScope();
    if (!scope || this.query.trim().length === 0) {
      this.resetMatches();
      return;
    }
    const previous = fresh ? undefined : this.matchRanges[this.currentIndex];
    const location = fresh ? null : this.matchLocations[this.currentIndex];
    const collected = collectThreadRanges(scope, this.query, MAX_FIND_MATCHES);
    this.matchScope = scope;
    this.matchRanges = collected.ranges;
    this.matchLocations = locateMatches(this.matchRanges);
    this.shadowRoots = collected.shadowRoots;
    this.totalMatches = this.matchRanges.length;

    if (this.totalMatches === 0) {
      this.currentIndex = -1;
    } else if (fresh) {
      this.currentIndex = findFirstVisibleMatchIndex(this.matchRanges, scope);
    } else {
      // Prefer an unchanged occurrence; if a row moved or rerendered, use its thread-scoped
      // identity and within-turn occurrence. A disappeared/untracked hit keeps the old clamp.
      const exact = previous ? this.matchRanges.findIndex((range, i) =>
        this.matchLocations[i]?.turn === location?.turn &&
        range.startContainer === previous.startContainer && range.startOffset === previous.startOffset &&
        range.endContainer === previous.endContainer && range.endOffset === previous.endOffset,
      ) : -1;
      const retained = exact >= 0 || !location ? exact : this.matchLocations.findIndex(
        (next) => next?.turn === location.turn && next.occurrence === location.occurrence,
      );
      this.currentIndex = retained >= 0 ? retained : Math.min(Math.max(this.currentIndex, 0), this.totalMatches - 1);
    }

    applyThreadHighlights(this.matchRanges, this.currentIndex, this.shadowRoots, this.theme);
    if (fresh && this.currentIndex >= 0) {
      revealMatchRange(this.matchRanges[this.currentIndex]);
    }
  }

  private async scheduleRefresh(): Promise<void> {
    const scope = this.resolveScope() as (Element & { updateComplete?: Promise<unknown> }) | null;
    if (scope?.updateComplete) {
      try {
        await scope.updateComplete;
      } catch {
        // Ignore child update errors; only refresh if still mounted and open.
      }
    }
    if (!this.isConnected || !this.open) {
      return;
    }
    this.refresh();
  }

  private resetMatches(): void {
    this.matchScope = null;
    this.matchRanges = [];
    this.matchLocations = [];
    this.shadowRoots = [];
    this.totalMatches = 0;
    this.currentIndex = -1;
    clearThreadHighlights();
  }
}

declare global {
  interface HTMLElementTagNameMap {
    "metre-find-bar": MetreFindBar;
  }
}
