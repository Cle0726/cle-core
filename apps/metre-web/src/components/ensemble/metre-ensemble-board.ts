// Full-conversation ensemble summary board (K8-3/K8-4 gap fill, dispatched 2026-12-06
// 03:23 UTC; extended 2026-12-07 for 1:1 visual parity with the real-machine baseline
// `metre-board-{day,night}.png`, Lane D): a standalone, reusable Lit custom element that
// renders the right-hand "总谱" panel -- a header with the Metre mark and transport
// actions, a 2x2 overview stat card, and five rounded section cards (节目单/声部/等你/
// 小节/改谱) -- for the whole conversation, alongside a pending-approval/question counter,
// a stale-data notice, and loading/empty states.
//
// This component owns no DOM globals, no timers, and no network/gateway access: the host
// assembles a plain view model (`EnsembleBoardModel`) from data shaped like
// `src/gateway/metre-board-projection.ts`'s `MetreBoardSnapshot` and passes it in; every
// user intent is forwarded as a `CustomEvent` so projection and persistence stay entirely
// outside this file, the same separation `metre-workbench-pane.ts` and
// `metre-offline-banner.ts` use. The view model is declared locally (not imported from
// `src/gateway/` or `ui/src/`) so this frontend package stays free of both dependencies.
// The 13x11-pixel M mark and the five section-card line icons are likewise reproduced
// locally from `ui/injections/laolao-metre-brand.js` and `ui/injections/laolao-metre-board.js`
// (this project's own prior UI, not a third party's) rather than imported, for the same
// reason.
//
// Status-label mapping note: the gateway's `VoiceMark` only has four values
// ("done" | "run" | "fail" | "wait"), but the dispatch calls for five labels --
// 正在运行/等待审批/已完成/出错/安静. "done" is the accumulator's default mark (set before any
// more specific condition matches), so it covers both a voice that actually finished and
// one that simply never became active. `endedAt` disambiguates: non-null means it ran to
// completion (已完成); null means it has been quiet all along (安静). See
// `describeVoiceStatus` below.
//
// Overview-stat note: `EnsembleBoardModel` carries only what the gateway projection can
// already give a thin view (the voice list, the pending count, loading/stale flags) plus
// two small optional fields this PR adds locally (`elapsedLabel`, `concurrencyLimit`) for
// the "奏了多久" and "在奏 / 上限" tiles; everything else in the 2x2 card (此刻, 在奏 count,
// 交回 · 出错) is derived from the voice list itself. Both new fields are optional so every
// existing caller/test that builds a model with only the original four fields keeps
// type-checking and behaving exactly as before.
//
// Scope note: this file and its test are the full extent of this PR. It is intentionally
// not wired into `metre-app.ts`, `main.ts`, or any other K8 surface -- that integration is
// later work. The close button dispatches `workbench-close` (the event name `metre-app.ts`
// already listens for) purely so that future wiring is a drop-in; nothing here assumes or
// requires that listener to exist.

import { LitElement, css, html, nothing, type PropertyValues, type TemplateResult } from "lit";
import { customElement, property, state } from "lit/decorators.js";
import { repeat } from "lit/directives/repeat.js";
import { unsafeSVG } from "lit/directives/unsafe-svg.js";

/** Lifecycle mark for a single voice, mirroring the gateway projection's `VoiceMark`. */
export type EnsembleVoiceMark = "done" | "run" | "fail" | "wait";

/** One row in the ensemble overview: a built-in session thread or an external bridged engine. */
export interface EnsembleVoiceView {
  readonly threadId: string;
  readonly parentThreadId: string | null;
  readonly title: string;
  readonly external: boolean;
  readonly provider: string | null;
  readonly mark: EnsembleVoiceMark;
  readonly endedAt: number | null;
}

/**
 * View model the host assembles from the board snapshot; this component never fetches it.
 *
 * `elapsedLabel` and `concurrencyLimit` are optional: omit them (or pass `null`) and the
 * corresponding overview tile shows "—" rather than fabricating a value.
 */
export interface EnsembleBoardModel {
  readonly voices: readonly EnsembleVoiceView[];
  readonly pendingCount: number;
  readonly loading: boolean;
  readonly stale: boolean;
  /** The board read failed with no earlier snapshot to fall back on. */
  readonly error?: boolean;
  /** Pre-formatted elapsed-time text for the "奏了多久" tile, e.g. "12 分钟". */
  readonly elapsedLabel?: string | null;
  /** The concurrency cap for the "在奏 / 上限" tile's denominator. */
  readonly concurrencyLimit?: number | null;
}

export interface EnsembleBoardSelectThreadDetail {
  readonly threadId: string;
}

export interface EnsembleBoardOpenPendingDetail {
  readonly threadId: string;
}

const EMPTY_MODEL: EnsembleBoardModel = Object.freeze({
  voices: [],
  pendingCount: 0,
  loading: false,
  stale: false,
  elapsedLabel: null,
  concurrencyLimit: null,
});

const MARK_PRIORITY: Readonly<Record<EnsembleVoiceMark, number>> = Object.freeze({
  fail: 0,
  wait: 1,
  run: 2,
  done: 3,
});

const MARK_DOT_CLASS: Readonly<Record<EnsembleVoiceMark, string>> = Object.freeze({
  fail: "dot--fail",
  wait: "dot--wait",
  run: "dot--run",
  done: "dot--done",
});

/** Chinese status label for a voice. "done" splits into 已完成/安静 by whether it ever ended. */
export function describeVoiceStatus(voice: Pick<EnsembleVoiceView, "mark" | "endedAt">): string {
  switch (voice.mark) {
    case "fail":
      return "出错";
    case "wait":
      return "等待审批";
    case "run":
      return "正在运行";
    case "done":
      return voice.endedAt !== null ? "已完成" : "安静";
  }
}

function isQuiet(voice: Pick<EnsembleVoiceView, "mark" | "endedAt">): boolean {
  return voice.mark === "done" && voice.endedAt === null;
}

function sortedVoices(voices: readonly EnsembleVoiceView[]): readonly EnsembleVoiceView[] {
  return voices.toSorted((a, b) => {
    const priority = MARK_PRIORITY[a.mark] - MARK_PRIORITY[b.mark];
    if (priority !== 0) {
      return priority;
    }
    return (a.title || a.threadId).localeCompare(b.title || b.threadId);
  });
}

// ---------- Metre mark (13x11 pixel "M"), reproduced from laolao-metre-brand.js's LOGO grid ----------
// '#' = ink square, '@' = pendulum bob (the one accent-colored square pair). Edit the grid,
// not the generated path strings -- `buildMarkSvg` regenerates them the same way the
// original injection script does, so the two stay pixel-identical.
const MARK_LOGO: readonly string[] = [
  "...##...##...",
  "...##...##...",
  "...##...##...",
  "..#..#.@@.#..",
  "..#..#.@@.#..",
  "..#..#.#..#..",
  "..#...#...#..",
  ".#....#....#.",
  ".#....#....#.",
  ".#....#....#.",
  "#############",
];

function buildMarkSvg(): string {
  let ink = "";
  let bob = "";
  MARK_LOGO.forEach((row, y) => {
    [...row].forEach((cell, x) => {
      if (cell === "#") {
        ink += `M${x + 0.06} ${y + 0.06}h0.88v0.88h-0.88z`;
      }
      if (cell === "@") {
        bob += `M${x + 0.06} ${y + 0.06}h0.88v0.88h-0.88z`;
      }
    });
  });
  return `<svg class="board-logo" viewBox="0 0 13 11" shape-rendering="crispEdges" role="img" aria-label="Metre"><path d="${ink}" fill="currentColor"/><path d="${bob}" fill="var(--metre-accent, #96681c)"/></svg>`;
}

const MARK_SVG_MARKUP = buildMarkSvg();

// ---------- Small line icons, path data reproduced verbatim from laolao-metre-board.js's ICON map ----------
const SECTION_ICON_PATH: Readonly<Record<"programme" | "parts" | "cues" | "bars" | "revisions", string>> =
  Object.freeze({
    programme: "M5 5.5h1.5M5 10h1.5M5 14.5h1.5M9 5.5h6M9 10h6M9 14.5h6",
    parts: "M10 3.5v4M10 7.5H5.5v3.5M10 7.5h4.5v3.5M3.5 11h4v4.5h-4zM12.5 11h4v4.5h-4z",
    cues: "M3.5 11.5l2-7h9l2 7v4h-13zM3.5 11.5h3.5l1 2h4l1-2h3.5",
    bars: "M10 5.5v4.5l3 2M16.5 10a6.5 6.5 0 1 1-13 0 6.5 6.5 0 0 1 13 0z",
    revisions: "M6 3.5h5.5L15 7v9.5H6zM11 3.5V7h4M8.5 11h4M10.5 9v4",
  });

function sectionIconSvg(name: keyof typeof SECTION_ICON_PATH): string {
  return `<svg class="board-card__icon" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${SECTION_ICON_PATH[name]}"/></svg>`;
}

// A quarter-rest glyph (sixth-revision empty state: "点阵四分休止符" to the left of the
// empty-section text), drawn once as a constant rather than regenerated per render.
const REST_ICON_SVG =
  '<svg class="rest-icon" viewBox="0 0 18 24" aria-hidden="true"><path d="M5 2c3 3-2 5 2 8-4 1-4 5 1 6-5 0-7-3-5-7 1-2 4-2 2-4-1-1-2-2 0-3zM6 14c2 2 0 4-1 5-1 1 0 3 2 4" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>';

const REFRESH_ICON_SVG =
  '<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 10a6 6 0 0 1 10.2-4.2M16 10a6 6 0 0 1-10.2 4.2M4 3.5V7h3.5M16 16.5V13h-3.5"/></svg>';

const CLOSE_ICON_SVG =
  '<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" aria-hidden="true"><path d="M5 5l10 10M15 5L5 15"/></svg>';

@customElement("metre-ensemble-board")
export class MetreEnsembleBoard extends LitElement {
  @property({ attribute: false }) model: EnsembleBoardModel = EMPTY_MODEL;

  @state() private pendingOnly = false;
  @state() private focusedIndex = 0;

  static override styles = css`
    :host {
      display: block;
      font-family: var(--metre-sans, sans-serif);
      color: var(--metre-text, #1b1a18);
      background: var(--metre-bg, #faf9f5);
    }
    .board {
      display: flex;
      flex-direction: column;
      gap: 12px;
      padding: 16px 18px;
    }

    /* ---------- head: mark + title, transport actions ---------- */
    .board-head {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
    }
    .board-head__title {
      display: flex;
      align-items: center;
      gap: 10px;
      flex: none;
    }
    .board-logo {
      width: 22px;
      height: 22px;
      flex: none;
      color: var(--metre-text, #1b1a18);
    }
    .board-title {
      margin: 0;
      font: 400 22px/1.2 var(--metre-serif, Georgia, serif);
      color: var(--metre-text, #1b1a18);
      white-space: nowrap;
    }
    .board-head__actions {
      display: flex;
      flex-wrap: wrap;
      max-width: 100%;
      align-items: center;
      gap: 8px;
      flex: none;
    }
    .action-btn {
      appearance: none;
      height: 30px;
      padding: 0 12px;
      border: 1px solid var(--metre-line-strong, #8f8d88);
      border-radius: 9px;
      background: var(--metre-card, var(--metre-surface, #ffffff));
      color: var(--metre-text, #1b1a18);
      font: 500 12px/1 var(--metre-sans, sans-serif);
      cursor: pointer;
    }
    .action-btn:hover {
      background: var(--metre-hover, #f0eee6);
    }
    .action-btn--stop {
      border-color: var(--metre-v4, #b0463a);
      color: var(--metre-v4, #b0463a);
    }
    .icon-btn {
      appearance: none;
      width: 30px;
      height: 30px;
      flex: none;
      display: grid;
      place-items: center;
      border: 1px solid var(--metre-line-strong, #8f8d88);
      border-radius: 9px;
      background: var(--metre-card, var(--metre-surface, #ffffff));
      color: var(--metre-muted, #77736b);
      cursor: pointer;
    }
    .icon-btn svg {
      width: 16px;
      height: 16px;
    }
    .close-btn {
      border: 0;
      background: transparent;
    }
    .close-btn:hover,
    .icon-btn:hover {
      background: var(--metre-hover, #f0eee6);
      color: var(--metre-text, #1b1a18);
    }
    .action-btn:focus-visible,
    .icon-btn:focus-visible,
    .pending-badge:focus-visible,
    .voice-item:focus-visible {
      outline: 2px solid var(--metre-accent, #2f4bb0);
      outline-offset: 2px;
    }

    /* ---------- 2x2 overview stat card ---------- */
    .stat-card {
      display: grid;
      grid-template-columns: 1fr 1fr;
      grid-template-rows: 1fr 1fr;
      border-radius: 14px;
      border: 1px solid var(--metre-line, #e4e2dc);
      background: var(--metre-card, var(--metre-surface, #ffffff));
      box-shadow: 0 1px 2px rgba(0, 0, 0, 0.03);
      overflow: hidden;
    }
    .stat-cell {
      display: flex;
      flex-direction: column;
      gap: 4px;
      padding: 10px 12px;
      min-width: 0;
    }
    .stat-cell--now,
    .stat-cell--elapsed {
      border-bottom: 1px solid var(--metre-line, #e4e2dc);
    }
    .stat-cell--now,
    .stat-cell--running {
      border-right: 1px solid var(--metre-line, #e4e2dc);
    }
    .stat-label {
      font-size: 11px;
      color: var(--metre-muted, #77736b);
    }
    .stat-value {
      font: 400 18px/1.2 var(--metre-serif, Georgia, serif);
      color: var(--metre-text, #1b1a18);
      font-variant-numeric: tabular-nums;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }

    /* ---------- section cards ---------- */
    .sections {
      display: flex;
      flex-direction: column;
      gap: 12px;
    }
    .board-card {
      border-radius: 14px;
      border: 1px solid var(--metre-line, #e4e2dc);
      background: var(--metre-card, var(--metre-surface, #ffffff));
      padding: 14px 16px;
    }
    .board-card__head {
      display: flex;
      align-items: baseline;
      gap: 8px;
      padding-bottom: 10px;
      margin-bottom: 10px;
      border-bottom: 1px solid var(--metre-line, #e4e2dc);
    }
    .board-card__icon {
      width: 18px;
      height: 18px;
      flex: none;
      align-self: center;
      color: var(--metre-v1, #2f4bb0);
    }
    .board-card__title {
      margin: 0;
      font: 600 14px/1.3 var(--metre-sans, sans-serif);
      color: var(--metre-text, #1b1a18);
    }
    .board-card__en {
      margin-left: auto;
      font: 500 11px/1 var(--metre-mono, ui-monospace, Consolas, monospace);
      letter-spacing: 0.08em;
      text-transform: uppercase;
      color: var(--metre-muted, #77736b);
      white-space: nowrap;
    }

    /* empty-section state: quarter-rest glyph + copy */
    .empty-rest {
      display: flex;
      align-items: center;
      gap: 14px;
      margin: 6px 0;
    }
    .rest-icon {
      flex: none;
      width: 18px;
      height: 24px;
      color: var(--metre-muted, #77736b);
      opacity: 0.6;
    }
    .empty-rest-text {
      font-size: 13px;
      color: var(--metre-muted, #77736b);
    }

    /* ---------- 等你/CUES: pending filter pill ---------- */
    .pending-badge {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      padding: 2px 10px;
      border-radius: 999px;
      border: 1px solid var(--metre-line-strong, #8f8d88);
      background: transparent;
      color: var(--metre-muted, #77736b);
      font: inherit;
      font-size: 12px;
      cursor: pointer;
    }
    .pending-badge.has-pending {
      border-color: var(--metre-v4, #b0463a);
      color: var(--metre-v4, #b0463a);
      background: var(--metre-accent-soft, rgba(47, 75, 176, 0.1));
    }
    @media (prefers-reduced-motion: no-preference) {
      .pending-badge.has-pending {
        animation: ensemble-pulse 2.4s ease-in-out infinite;
      }
    }
    @keyframes ensemble-pulse {
      0%,
      100% {
        opacity: 1;
      }
      50% {
        opacity: 0.6;
      }
    }

    /* ---------- 声部/PARTS: stale notice, loading, empty, voice list (unchanged contract) ---------- */
    .stale-banner {
      padding: 6px 10px;
      margin: -14px -16px 10px;
      font-size: 12px;
      color: var(--metre-muted, #77736b);
      background: var(--metre-sidebar, #f0efeb);
      border-bottom: 1px solid var(--metre-line, #e4e2dc);
      border-radius: 14px 14px 0 0;
    }
    .inline-error {
      color: var(--metre-danger);
      font-size: 0.875rem;
    }
    .loading,
    .empty-state {
      padding: 24px 12px;
      text-align: center;
      color: var(--metre-muted, #77736b);
      font-size: 13px;
    }
    .voice-list {
      display: flex;
      flex-direction: column;
    }
    .voice-item {
      display: flex;
      align-items: center;
      gap: 8px;
      padding: 8px 0;
      cursor: pointer;
      border-bottom: 1px solid var(--metre-line, #e4e2dc);
    }
    .voice-item:last-child {
      border-bottom: 0;
    }
    .voice-item.nested {
      padding-left: 20px;
    }
    .voice-item:hover {
      background: var(--metre-sidebar-hover, #e8e6e0);
    }
    .nested-marker {
      color: var(--metre-muted, #77736b);
      font-size: 11px;
    }
    .dot {
      width: 8px;
      height: 8px;
      border-radius: 50%;
      flex-shrink: 0;
    }
    .dot--run {
      background: var(--metre-accent, #2f4bb0);
    }
    .dot--wait {
      background: var(--metre-v4, #b0463a);
    }
    .dot--fail {
      background: var(--metre-danger, #a8432f);
    }
    .dot--done {
      background: var(--metre-v2, #6f8466);
    }
    .dot--quiet {
      background: var(--metre-muted, #77736b);
    }
    .title {
      flex: 1;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    .status-label {
      font-size: 12px;
      color: var(--metre-muted, #77736b);
    }
    .badge-external {
      font-size: 11px;
      padding: 1px 6px;
      border-radius: 4px;
      border: 1px solid var(--metre-line-strong, #8f8d88);
      color: var(--metre-sidebar-muted, #625f57);
    }
    .pending-action {
      font: inherit;
      font-size: 12px;
      border: 1px solid var(--metre-v4, #b0463a);
      color: var(--metre-v4, #b0463a);
      background: transparent;
      border-radius: 4px;
      padding: 2px 8px;
      cursor: pointer;
    }
  `;

  protected override willUpdate(changed: PropertyValues<this>): void {
    if (!changed.has("model")) return;
    const previous = changed.get("model");
    const id = previous && this.visibleVoices(previous)[this.focusedIndex]?.threadId;
    const visible = this.visibleVoices();
    const retained = id === undefined ? -1 : visible.findIndex((voice) => voice.threadId === id);
    this.focusedIndex = retained >= 0 ? retained : Math.max(0, Math.min(this.focusedIndex, visible.length - 1));
  }

  protected override update(changed: PropertyValues<this>): void {
    const root = this.shadowRoot;
    const row = root?.activeElement;
    const list = row?.parentElement;
    const doc = this.ownerDocument;
    if (!changed.has("model") || !root || !(row instanceof HTMLElement) ||
        !row.matches('.voice-item[role="option"][tabindex="0"]') || !list?.matches(".voice-list") ||
        !doc.hasFocus()) {
      super.update(changed);
      return;
    }
    const id = row.dataset.threadId;
    const next = this.visibleVoices().findIndex((voice) => voice.threadId === id);
    if (next < 0 || next === [...list.children].indexOf(row)) {
      super.update(changed);
      return;
    }

    // A keyed reorder can detach and reinsert the same focused node. Only hand
    // focus back for that exact move, inside this one synchronous render.
    const observer = new MutationObserver(() => {});
    const listeners = new AbortController();
    let focusHandedOff = false;
    const watchFocus = (event: Event) => { if (event.composedPath()[0] !== row) focusHandedOff = true; };
    for (let scope: Node = root; ; ) {
      scope.addEventListener("focusin", watchFocus, { capture: true, signal: listeners.signal });
      if (!(scope instanceof ShadowRoot)) break;
      scope = scope.host.getRootNode();
    }
    observer.observe(list, { childList: true });
    try {
      super.update(changed);
      const records = observer.takeRecords();
      const vacant = !doc.activeElement || doc.activeElement === doc.body || doc.activeElement === doc.documentElement;
      if (vacant && doc.hasFocus() && !root.activeElement && !focusHandedOff && row.isConnected &&
          row.parentElement === list && row.dataset.threadId === id && row.tabIndex === 0 &&
          records.some((m) => [...m.removedNodes].includes(row)) &&
          records.some((m) => [...m.addedNodes].includes(row))) {
        row.focus({ preventScroll: true });
      }
    } finally {
      observer.disconnect();
      listeners.abort();
    }
  }

  @property({ type: Boolean, attribute: false })
  useLiveDetails = false;

  override render(): TemplateResult {
    const model = this.model;
    return html`
      <div class="board">
        ${this.renderHead()}
        ${this.renderStatCard(model)}
        <div class="sections">
          ${this.useLiveDetails ? nothing : this.renderProgrammeCard()}
          ${this.renderPartsCard(model)}
          ${this.useLiveDetails
            ? html`<slot name="live-details"></slot>`
            : html`${this.renderCuesCard(model)}${this.renderBarsCard()}${this.renderRevisionsCard()}`}
        </div>
      </div>
    `;
  }

  private renderHead(): TemplateResult {
    return html`
      <div class="board-head">
        <div class="board-head__title">
          <span aria-hidden="true">${unsafeSVG(MARK_SVG_MARKUP)}</span>
          <h2 class="board-title">总谱</h2>
        </div>
        <div class="board-head__actions">
          ${this.useLiveDetails
            ? nothing
            : html`<button type="button" class="action-btn action-btn--pause" @click=${this.handlePause}>
            暂停分谱
          </button>
          <button type="button" class="action-btn action-btn--stop" @click=${this.handleStopAll}>
            全体收住
          </button>
          <button
            type="button"
            class="icon-btn refresh-btn"
            aria-label="刷新"
            title="刷新"
            @click=${this.handleRefresh}
          >
            ${unsafeSVG(REFRESH_ICON_SVG)}
          </button>`}
          <button
            type="button"
            class="icon-btn close-btn"
            aria-label="收起总谱"
            @click=${this.handleClose}
          >
            ${unsafeSVG(CLOSE_ICON_SVG)}
          </button>
        </div>
      </div>
    `;
  }

  private renderStatCard(model: EnsembleBoardModel): TemplateResult {
    const voices = model.voices;
    const runningCount = voices.filter((voice) => voice.mark === "run").length;
    const doneCount = voices.filter((voice) => voice.mark === "done" && voice.endedAt !== null).length;
    const failCount = voices.filter((voice) => voice.mark === "fail").length;

    const nowLabel = model.pendingCount > 0 ? "待答" : runningCount > 0 ? "在奏" : "—";
    const elapsedLabel = model.elapsedLabel ?? "—";
    const runningLabel = voices.length > 0 ? String(runningCount) : "—";
    const limitLabel = model.concurrencyLimit != null ? String(model.concurrencyLimit) : "—";
    const returnedLabel = voices.length > 0 ? `${doneCount} · ${failCount}` : "— · —";

    return html`
      <div class="stat-card">
        <div class="stat-cell stat-cell--now">
          <span class="stat-label">此刻</span>
          <span class="stat-value">${nowLabel}</span>
        </div>
        <div class="stat-cell stat-cell--elapsed">
          <span class="stat-label">奏了多久</span>
          <span class="stat-value">${elapsedLabel}</span>
        </div>
        <div class="stat-cell stat-cell--running">
          <span class="stat-label">在奏 / 上限</span>
          <span class="stat-value">${runningLabel} / ${limitLabel}</span>
        </div>
        <div class="stat-cell stat-cell--done">
          <span class="stat-label">交回 · 出错</span>
          <span class="stat-value">${returnedLabel}</span>
        </div>
      </div>
    `;
  }

  private renderCardHead(icon: keyof typeof SECTION_ICON_PATH, title: string, en: string): TemplateResult {
    return html`
      <div class="board-card__head">
        ${unsafeSVG(sectionIconSvg(icon))}
        <h3 class="board-card__title">${title}</h3>
        ${this.useLiveDetails ? nothing : html`<span class="board-card__en" aria-hidden="true">${en}</span>`}
      </div>
    `;
  }

  private renderEmptyRest(message: string): TemplateResult {
    return html`
      <div class="empty-rest">
        ${unsafeSVG(REST_ICON_SVG)}
        <span class="empty-rest-text">${message}</span>
      </div>
    `;
  }

  private renderProgrammeCard(): TemplateResult {
    // No programme data reaches this component yet (out of this PR's scope -- see the
    // file banner); always render the empty state.
    return html`
      <section class="board-card" data-section="programme">
        ${this.renderCardHead("programme", "节目单", "PROGRAMME")}
        ${this.renderEmptyRest("暂无节目单")}
      </section>
    `;
  }

  private renderPartsCard(model: EnsembleBoardModel): TemplateResult {
    const visible = this.visibleVoices();
    return html`
      <section class="board-card" data-section="parts">
        ${this.renderCardHead("parts", "声部", "PARTS")}
        ${model.stale
          ? html`<div class="stale-banner" role="status">连接已断开，显示断线前的数据</div>`
          : nothing}
        ${model.loading
          ? html`<div class="loading" role="status">正在读取总谱…</div>`
          : model.error
            ? html`<p class="inline-error" role="alert">读取失败</p>`
            : this.renderVoiceList(visible)}
      </section>
    `;
  }

  private renderVoiceList(visible: readonly EnsembleVoiceView[]): TemplateResult {
    if (visible.length === 0) {
      const message = this.pendingOnly ? "没有待答事项" : "当前没有活跃声部";
      return html`<div class="empty-state">${message}</div>`;
    }
    return html`
      <div class="voice-list" role="listbox" aria-label="会话声部列表" @keydown=${this.handleKeydown}>
        ${repeat(visible, (voice) => voice.threadId, (voice, index) => this.renderVoice(voice, index))}
      </div>
    `;
  }

  private renderVoice(voice: EnsembleVoiceView, index: number): TemplateResult {
    const nested = voice.parentThreadId !== null;
    const dotClass = isQuiet(voice) ? "dot--quiet" : MARK_DOT_CLASS[voice.mark];
    return html`
      <div
        class=${`voice-item${nested ? " nested" : ""}`}
        role="option"
        aria-selected=${index === this.focusedIndex ? "true" : "false"}
        tabindex=${index === this.focusedIndex ? "0" : "-1"}
        data-thread-id=${voice.threadId}
        @click=${() => this.selectThread(voice.threadId)}
      >
        ${nested ? html`<span class="nested-marker">↳</span>` : nothing}
        <span class=${`dot ${dotClass}`}></span>
        <span class="title">${voice.title || voice.threadId}</span>
        <span class="status-label">${describeVoiceStatus(voice)}</span>
        ${voice.external
          ? html`<span class="badge-external">${voice.provider ?? "外部引擎"}</span>`
          : nothing}
        ${voice.mark === "wait"
          ? html`<button
              type="button"
              class="pending-action"
              @click=${(event: Event) => this.openPending(event, voice.threadId)}
            >
              去处理
            </button>`
          : nothing}
      </div>
    `;
  }

  private renderCuesCard(model: EnsembleBoardModel): TemplateResult {
    return html`
      <section class="board-card" data-section="cues">
        ${this.renderCardHead("cues", "等你", "CUES")}
        <button
          type="button"
          class=${`pending-badge${model.pendingCount > 0 ? " has-pending" : ""}`}
          aria-pressed=${this.pendingOnly ? "true" : "false"}
          @click=${this.togglePendingOnly}
        >
          待处理 ${model.pendingCount}
        </button>
        ${model.pendingCount === 0 ? this.renderEmptyRest("暂无") : nothing}
      </section>
    `;
  }

  private renderBarsCard(): TemplateResult {
    return html`
      <section class="board-card" data-section="bars">
        ${this.renderCardHead("bars", "小节", "BARS")}
        ${this.renderEmptyRest("暂无记录")}
      </section>
    `;
  }

  private renderRevisionsCard(): TemplateResult {
    return html`
      <section class="board-card" data-section="revisions">
        ${this.renderCardHead("revisions", "改谱", "REVISIONS")}
        ${this.renderEmptyRest("暂无改动")}
      </section>
    `;
  }

  private visibleVoices(model: EnsembleBoardModel = this.model): readonly EnsembleVoiceView[] {
    const sorted = sortedVoices(model.voices);
    return this.pendingOnly ? sorted.filter((voice) => voice.mark === "wait") : sorted;
  }

  private togglePendingOnly(): void {
    this.pendingOnly = !this.pendingOnly;
    this.focusedIndex = 0;
  }

  private handleRefresh(): void {
    this.dispatchEvent(new CustomEvent("metre-board-refresh", { bubbles: true, composed: true }));
  }

  private handlePause(): void {
    this.dispatchEvent(new CustomEvent("metre-board-pause", { bubbles: true, composed: true }));
  }

  private handleStopAll(): void {
    this.dispatchEvent(new CustomEvent("metre-board-stop-all", { bubbles: true, composed: true }));
  }

  private handleClose(): void {
    this.dispatchEvent(new CustomEvent("workbench-close", { bubbles: true, composed: true }));
  }

  private selectThread(threadId: string): void {
    this.dispatchEvent(
      new CustomEvent<EnsembleBoardSelectThreadDetail>("metre-board-select-thread", {
        detail: { threadId },
        bubbles: true,
        composed: true,
      }),
    );
  }

  private openPending(event: Event, threadId: string): void {
    event.stopPropagation();
    this.dispatchEvent(
      new CustomEvent<EnsembleBoardOpenPendingDetail>("metre-board-open-pending", {
        detail: { threadId },
        bubbles: true,
        composed: true,
      }),
    );
  }

  private handleKeydown(event: KeyboardEvent): void {
    const visible = this.visibleVoices();
    if (visible.length === 0) {
      return;
    }
    if (event.key === "ArrowDown") {
      event.preventDefault();
      this.focusedIndex = Math.min(this.focusedIndex + 1, visible.length - 1);
      this.focusItem(this.focusedIndex);
      return;
    }
    if (event.key === "ArrowUp") {
      event.preventDefault();
      this.focusedIndex = Math.max(this.focusedIndex - 1, 0);
      this.focusItem(this.focusedIndex);
      return;
    }
    if (event.key === "Enter") {
      event.preventDefault();
      const voice = visible[this.focusedIndex];
      if (voice) {
        this.selectThread(voice.threadId);
      }
    }
  }

  private focusItem(index: number): void {
    void this.updateComplete.then(() => {
      const items = this.shadowRoot?.querySelectorAll<HTMLElement>(".voice-item");
      items?.[index]?.focus();
    });
  }
}

declare global {
  interface HTMLElementTagNameMap {
    "metre-ensemble-board": MetreEnsembleBoard;
  }
}
