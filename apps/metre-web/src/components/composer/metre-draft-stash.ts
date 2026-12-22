// "Rest" draft stash next to the composer's send button (K6 migration of the
// legacy laolao-metre-stash.js injection).
//
// - "Rest" puts the current draft into this session's stash and clears the
//   composer; it is aria-disabled while the draft is blank, the stash is full
//   or storage is unusable (the draft then stays where it is).
// - With stashed drafts a count badge appears; it opens a small dialog listing
//   each one (preview, relative time, 取回, ×). 取回 is disabled unless the
//   composer is empty, so a restore never overwrites what is being written.
// - Escape / outside click close the dialog; focus returns to the badge.
//
// The host owns the draft: this element only reads `draft` and asks for a new
// value through `metre-draft-stash-change`. Document listeners exist only while
// the dialog is open. No observers, timers or window globals.

import { LitElement, css, html, nothing, type PropertyValues, type TemplateResult } from "lit";
import { customElement, property, state } from "lit/decorators.js";
import { isImeEvent } from "../../a11y/shortcut-router.js";
import {
  MAX_DRAFT_STASH,
  clipDraft,
  loadDraftStash,
  newDraftStashId,
  pushDraftStash,
  removeDraftStash,
  saveDraftStash,
  stashAgo,
  type DraftStashItem,
  type DraftStashStorage,
} from "./draft-stash.ts";

/** Asks the host to replace the composer draft (and refocus the input). */
export const DRAFT_STASH_CHANGE_EVENT = "metre-draft-stash-change";

export interface DraftStashChangeDetail {
  readonly value: string;
}

export const STASH_UNAVAILABLE_TEXT = "暂存不可用，原文保留在输入框";
export const STASH_FULL_TEXT = "暂存已满，请先取回或删除";

function defaultStashStorage(): DraftStashStorage | null {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}

type PendingFocus = "menu" | "badge" | null;

@customElement("metre-draft-stash")
export class MetreDraftStash extends LitElement {
  /** The composer's current draft (read-only here). */
  @property({ attribute: false }) draft = "";
  /** Stashes are kept per session; empty hides the control. */
  @property({ attribute: false }) sessionKey = "";
  @property({ attribute: false }) storage: DraftStashStorage | null = defaultStashStorage();
  /** Clock for the relative-time labels (injectable for deterministic tests / gallery). */
  @property({ attribute: false }) now: () => number = Date.now;
  /** Whether the stash dialog is open. */
  @property({ attribute: false }) open = false;

  @state() private items: readonly DraftStashItem[] | null = null;
  /** Session whose last stash write failed. */
  @state() private failedSession = "";

  private pendingFocus: PendingFocus = null;

  static override styles = css`
    :host {
      position: relative;
      display: inline-block;
      flex: none;
      width: 34px;
      height: 34px;
    }
    :host([hidden]) {
      display: none;
    }
    .rest,
    .count {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      height: 34px;
      border: 0;
      border-radius: 7px;
      background: transparent;
      color: var(--metre-text);
      cursor: pointer;
    }
    .rest {
      width: 34px;
      padding: 0;
      font: italic 400 11px/1 var(--metre-serif, Georgia, serif);
      letter-spacing: 0.01em;
    }
    .count {
      position: absolute;
      top: -6px;
      right: -6px;
      min-width: 18px;
      height: 18px;
      padding: 0 3px;
      border: 1px solid color-mix(in srgb, var(--metre-accent) 40%, transparent);
      border-radius: 4px;
      color: var(--metre-accent);
      font: 500 12px/1 var(--metre-mono, ui-monospace, monospace);
      font-variant-numeric: tabular-nums;
    }
    .count[hidden] {
      display: none;
    }
    .count[aria-expanded="true"] {
      background: color-mix(in srgb, var(--metre-accent) 12%, transparent);
    }
    .action:not([aria-disabled="true"]) .rest:hover,
    .count:hover {
      background: var(--metre-sidebar-hover);
    }
    .action:not([aria-disabled="true"]) .rest:active,
    .count:active {
      background: color-mix(in srgb, var(--metre-text) 10%, transparent);
    }
    .rest:focus-visible,
    .count:focus-visible,
    .menu-btn:focus-visible {
      outline: 2px solid var(--metre-accent);
      outline-offset: 2px;
    }
    .action[aria-disabled="true"] .rest {
      color: var(--metre-muted);
      cursor: default;
    }
    .notice {
      position: absolute;
      width: 1px;
      height: 1px;
      overflow: hidden;
      clip-path: inset(50%);
    }
    .menu {
      position: absolute;
      right: 0;
      /* The button sits 19px below the composer card's top edge (border + padding + the
         empty attachments row's gap); 26px opens the dialog just clear of the card. */
      bottom: calc(100% + 26px);
      z-index: 1000;
      box-sizing: border-box;
      width: min(360px, calc(100vw - 16px));
      max-height: min(320px, 50vh);
      overflow: auto;
      padding: 4px;
      border: 1px solid var(--metre-line-strong);
      border-radius: 8px;
      background: var(--metre-surface);
      color: var(--metre-text);
      box-shadow: 0 6px 24px rgba(0, 0, 0, 0.1);
      font: 400 13px/1.4 var(--metre-sans, system-ui, sans-serif);
    }
    .menu-head {
      padding: 6px 8px 4px;
      color: var(--metre-muted);
      font: italic 400 13px/1 var(--metre-serif, Georgia, serif);
    }
    .menu-list {
      list-style: none;
      margin: 0;
      padding: 0;
    }
    .menu-row {
      display: flex;
      align-items: center;
      gap: 8px;
      min-height: 30px;
      padding: 0 4px 0 8px;
      border-radius: 6px;
    }
    .menu-row:hover {
      background: var(--metre-sidebar-hover);
    }
    .menu-text {
      flex: 1 1 auto;
      min-width: 0;
      overflow: hidden;
      white-space: nowrap;
      text-overflow: ellipsis;
    }
    .menu-when {
      flex: 0 0 auto;
      color: var(--metre-muted);
      font-size: 11.5px;
      font-variant-numeric: tabular-nums;
    }
    .menu-btn {
      flex: 0 0 auto;
      height: 24px;
      min-width: 24px;
      padding: 0 6px;
      border: 0;
      border-radius: 5px;
      background: transparent;
      color: var(--metre-text);
      font: inherit;
      cursor: pointer;
    }
    .menu-btn:hover:not(:disabled) {
      background: color-mix(in srgb, var(--metre-text) 8%, transparent);
    }
    .menu-btn:disabled {
      cursor: default;
      opacity: 0.45;
    }
    .take {
      color: var(--metre-accent);
    }
    .drop {
      color: var(--metre-muted);
    }
    @media (prefers-reduced-motion: no-preference) {
      .menu {
        animation: stash-in 120ms ease-out;
      }
    }
    @keyframes stash-in {
      from {
        opacity: 0;
        transform: translateY(4px);
      }
    }
  `;

  override willUpdate(changed: PropertyValues<this>): void {
    if (!this.hasUpdated || changed.has("sessionKey") || changed.has("storage")) {
      this.items = loadDraftStash(this.storage, this.sessionKey);
      if (this.hasUpdated) {
        this.open = false;
      }
    }
    if (this.open && (this.items?.length ?? 0) === 0) {
      this.open = false;
    }
    this.hidden = !this.sessionKey;
  }

  override connectedCallback(): void {
    super.connectedCallback();
    if (this.open) {
      this.addDocumentListeners();
    }
  }

  override updated(changed: PropertyValues<this>): void {
    if (changed.has("open")) {
      if (this.open && this.isConnected) {
        this.addDocumentListeners();
      } else {
        this.removeDocumentListeners();
      }
    }
    const focus = this.pendingFocus;
    this.pendingFocus = null;
    if (focus === "menu") {
      this.renderRoot.querySelector<HTMLButtonElement>(".menu button:not(:disabled)")?.focus();
    } else if (focus === "badge") {
      const count = this.renderRoot.querySelector<HTMLButtonElement>(".count");
      (count && !count.hidden ? count : this.renderRoot.querySelector<HTMLButtonElement>(".rest"))?.focus();
    }
  }

  override disconnectedCallback(): void {
    super.disconnectedCallback();
    this.removeDocumentListeners();
  }

  override render(): TemplateResult | typeof nothing {
    if (!this.sessionKey) {
      return nothing;
    }
    const list = this.items;
    const count = list?.length ?? 0;
    const full = count >= MAX_DRAFT_STASH;
    const blank = this.draft.trim().length === 0;
    const tooltip = !list
      ? STASH_UNAVAILABLE_TEXT
      : full
        ? STASH_FULL_TEXT
        : blank
          ? "暂存：输入框是空的，写点什么再收起来"
          : "暂存：把输入框里写的先收起来，等会儿再取回";
    const notice =
      !list || this.failedSession === this.sessionKey ? STASH_UNAVAILABLE_TEXT : full ? STASH_FULL_TEXT : "";
    return html`
      <span class="action" aria-disabled=${String(blank || !list || full)}>
        <button
          type="button"
          class="rest"
          aria-label="暂存：把输入框里写的先收起来"
          title=${tooltip}
          @click=${() => this.stashNow()}
        >Rest</button>
      </span>
      <button
        type="button"
        class="count"
        ?hidden=${count === 0}
        aria-haspopup="dialog"
        aria-expanded=${String(this.open)}
        aria-label=${`查看暂存的 ${count} 条草稿`}
        title=${`暂存的 ${count} 条草稿`}
        @click=${() => this.toggleMenu()}
      >${count}</button>
      <span class="notice" role="status">${notice}</span>
      ${this.open && list && count > 0 ? this.renderMenu(list) : nothing}
    `;
  }

  private renderMenu(list: readonly DraftStashItem[]): TemplateResult {
    const { sessionKey, storage } = this;
    const isCurrent = () => this.sessionKey === sessionKey && this.storage === storage;
    const now = this.now();
    const canTake = this.draft === "";
    return html`
      <div class="menu" role="dialog" aria-label="暂存的草稿">
        <div class="menu-head">暂存 ${list.length} · 输入框为空时可取回</div>
        <ol class="menu-list">
          ${list.map(
            (item) => html`
              <li class="menu-row">
                <span class="menu-text" title=${item.text.slice(0, 400)}>${clipDraft(item.text, 60)}</span>
                <span class="menu-when">${stashAgo(Number(item.at) || now, now)}</span>
                <button
                  type="button"
                  class="menu-btn take"
                  ?disabled=${!canTake}
                  aria-label=${`取回到输入框：${clipDraft(item.text, 20)}`}
                  @click=${() => isCurrent() && this.restore(item.id)}
                >取回</button>
                <button
                  type="button"
                  class="menu-btn drop"
                  @keydown=${(event: KeyboardEvent) => {
                    // The next delete button can receive focus before Enter is released.
                    if (event.key === "Enter" && event.repeat) {
                      event.preventDefault();
                    }
                  }}
                  aria-label="删除这条暂存"
                  title="删除这条暂存"
                  @click=${() => isCurrent() && this.drop(item.id)}
                >×</button>
              </li>
            `,
          )}
        </ol>
      </div>
    `;
  }

  private emitDraft(value: string): void {
    this.dispatchEvent(
      new CustomEvent<DraftStashChangeDetail>(DRAFT_STASH_CHANGE_EVENT, {
        detail: { value },
        bubbles: true,
        composed: true,
      }),
    );
  }

  /** Stash the current draft; false when nothing changed (draft kept as-is). */
  stashNow(): boolean {
    const list = loadDraftStash(this.storage, this.sessionKey);
    this.items = list;
    if (!list || !this.draft.trim()) {
      return false;
    }
    const now = this.now();
    const next = pushDraftStash(list, { id: newDraftStashId(now), text: this.draft, at: now });
    if (!next) {
      return false;
    }
    if (!saveDraftStash(this.storage, this.sessionKey, next)) {
      this.failedSession = this.sessionKey;
      return false;
    }
    this.failedSession = "";
    this.items = next;
    this.emitDraft("");
    return true;
  }

  /** Restore one stashed draft into an empty composer. */
  restore(id: string): boolean {
    const { storage, sessionKey } = this;
    const list = loadDraftStash(storage, sessionKey);
    const item = list?.find((entry) => entry.id === id);
    if (!list || !item || this.draft !== "") {
      return false;
    }
    // Write the draft back before removing it from the stash: a failed
    // storage write can only duplicate the draft, never lose it.
    this.emitDraft(item.text);
    // A host listener can synchronously switch owners before dispatch returns.
    if (this.sessionKey !== sessionKey || this.storage !== storage) {
      return false;
    }
    // The same listener can also write to this session's stash. Remove only
    // the exact draft we emitted, preserving any edits to the other entries.
    const latest = loadDraftStash(storage, sessionKey);
    this.items = latest;
    const current = latest?.find((entry) => entry.id === id);
    if (!latest || !current || current.text !== item.text || current.at !== item.at) {
      return false;
    }
    const next = removeDraftStash(latest, id);
    if (!saveDraftStash(storage, sessionKey, next)) {
      return false;
    }
    this.items = next;
    this.open = false;
    return true;
  }

  drop(id: string): void {
    const list = loadDraftStash(this.storage, this.sessionKey);
    if (!list) {
      return;
    }
    const next = removeDraftStash(list, id);
    if (!saveDraftStash(this.storage, this.sessionKey, next)) {
      return;
    }
    this.items = next;
    if (next.length === 0) {
      this.closeMenu(true);
    } else {
      this.pendingFocus = "menu";
    }
  }

  private toggleMenu(): void {
    if (this.open) {
      this.closeMenu(true);
      return;
    }
    this.items = loadDraftStash(this.storage, this.sessionKey);
    if ((this.items?.length ?? 0) === 0) {
      return;
    }
    this.open = true;
    this.pendingFocus = "menu";
  }

  private closeMenu(refocus: boolean): void {
    this.open = false;
    this.pendingFocus = refocus ? "badge" : null;
  }

  private readonly handleDocumentClick = (event: Event): void => {
    if (!event.composedPath().includes(this)) {
      this.closeMenu(false);
    }
  };

  private readonly handleDocumentKeydown = (event: KeyboardEvent): void => {
    // The stash is non-modal. A user can Tab back to the composer and open
    // its slash menu; Escape then belongs to that control, not this dialog.
    if (event.key !== "Escape" || isImeEvent(event)) {
      return;
    }
    const ownsKey = event.composedPath().includes(this) || this.shadowRoot?.activeElement != null;
    if (ownsKey) {
      event.preventDefault();
      event.stopPropagation();
      this.closeMenu(true);
    }
  };

  private addDocumentListeners(): void {
    this.ownerDocument.addEventListener("click", this.handleDocumentClick, true);
    this.ownerDocument.addEventListener("keydown", this.handleDocumentKeydown, true);
  }

  private removeDocumentListeners(): void {
    this.ownerDocument.removeEventListener("click", this.handleDocumentClick, true);
    this.ownerDocument.removeEventListener("keydown", this.handleDocumentKeydown, true);
  }
}

declare global {
  interface HTMLElementTagNameMap {
    "metre-draft-stash": MetreDraftStash;
  }
}
