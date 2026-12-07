/**
 * K8-3 composer 输入栏 Lit 视图组件（`<metre-composer-bar>`）：多行自适应输入框 + 附件/
 * 左侧工具/节拍档位三个插槽 + 排队计数徽标 + 发送/中止切换按钮。
 *
 * 纯展示 + 事件派发组件：不持有 composer 的队列/附件/引擎菜单等业务状态机，那些
 * 已在 `composer-controls.ts`（发送/双 Esc/IME 守卫）与 `composer-tempo.ts`（节拍档位）
 * 落地，并由 `../controllers/composer-controller.ts` 收拢成单一入口；本组件只复用
 * `composer-controls.ts` 的 `isSendableKeydown` 纯函数判断「这是不是一次真实的 Enter 提
 * 交」，剩下的输入框/插槽/按钮渲染与事件派发是这个文件自己的事。
 *
 * 本次改动以向后兼容的可选属性，把三个已合入 main 的辅助输入组件接进来：
 * - `attachments` 非空时渲染 `<metre-attachment-tray>`，并把它的移除事件转发为
 *   `metre-composer-attachment-remove`；
 * - `quotedReply` 非空时在输入框上方渲染 `<metre-quote-reply-pill>`，并把它的取消引用
 *   事件转发为 `metre-composer-quote-clear`；
 * - `slashCommands` 非空且草稿以 "/" 开头时渲染 `<metre-slash-menu-view>`，本组件自行
 *   持有 `SlashMenuState`：方向键切换高亮，Enter 在菜单打开时填充命令而不是直接提交
 *   消息，Esc 关闭菜单。三项新增属性均默认空值，不传时渲染结构与既有行为完全一致。
 *
 * 不引入 `metre-tempo-chip.ts`（避免与并行的 `kx10` 线冲突）——节拍档位通过
 * `slot="tempo"` 由上层组合传入；引擎/模型/权限芯片同理通过 `slot="leading"` 组合。
 *
 * Scope note: 本文件与其测试是这个 PR 的全部范围，不接入 `metre-app.ts` / `main.ts` /
 * `tokens.css` / `composer-controls.ts`——接线是后续 K8-3 PR 的事。
 */
import { LitElement, css, html, nothing, type PropertyValues, type TemplateResult } from "lit";
import { customElement, property, state } from "lit/decorators.js";
import type { AttachmentRemovedEventDetail } from "../attachments/metre-attachment-tray.ts";
import "../attachments/metre-attachment-tray.ts";
import { NO_QUOTED_REPLY, type QuoteReplyState } from "../assist/quote-reply-store.ts";
import "../assist/metre-quote-reply-pill.ts";
import {
  CLOSED_SLASH_MENU_STATE,
  closeSlashMenu as closeSlashMenuPure,
  filterSlashCommands as filterSlashCommandsPure,
  moveSlashMenuHighlight as moveSlashMenuHighlightPure,
  openSlashMenu as openSlashMenuPure,
  resolveHighlightedSlashCommand as resolveHighlightedSlashCommandPure,
  setSlashMenuQuery as setSlashMenuQueryPure,
  type SlashCommand,
  type SlashMenuState,
} from "../assist/slash-menu-state.ts";
import "../assist/metre-slash-menu-view.ts";
import { INITIAL_ATTACHMENT_MODEL, type AttachmentModel } from "../../state/attachment-state.ts";
import type { ComposerQueueItem } from "../../state/composer-queue-store.ts";
import type { SendKeyPreference } from "../settings/settings-store.ts";
import {
  composerEscAction,
  isComposerSubmitKeydown,
  isSendableKeydown as isSendableKeydownPure,
  nextEscArmedAt,
} from "./composer-controls.ts";
import "./metre-queue-strip.ts";

/** Fired on every keystroke in the textarea, with the live draft text. */
export const COMPOSER_INPUT_EVENT = "metre-composer-input";
/** Fired when the user submits a non-empty draft (Enter, or clicking "发送"). */
export const COMPOSER_SUBMIT_EVENT = "metre-composer-submit";
/** Fired when the user clicks "停止" while `streaming` is true. */
export const COMPOSER_ABORT_EVENT = "metre-composer-abort";
/** Fired when the user picks one or more files via the attach control. */
export const COMPOSER_ATTACH_EVENT = "metre-composer-attach";
/** Fired when the user removes one attachment from the optional attachment tray. */
export const COMPOSER_ATTACHMENT_REMOVE_EVENT = "metre-composer-attachment-remove";
/** Fired when the user dismisses the optional quoted-reply pill. */
export const COMPOSER_QUOTE_CLEAR_EVENT = "metre-composer-quote-clear";

export interface ComposerInputEventDetail {
  readonly value: string;
}

export interface ComposerSubmitEventDetail {
  readonly value: string;
}

export interface ComposerAttachEventDetail {
  readonly files: readonly File[];
}

export interface ComposerAttachmentRemoveEventDetail {
  readonly id: string;
}

/** Textarea stops growing past this height (CSS px) and scrolls internally instead. */
const MAX_TEXTAREA_HEIGHT_PX = 160;

@customElement("metre-composer-bar")
export class MetreComposerBar extends LitElement {
  /** The current draft text. Owned by the host; this component never mutates it itself. */
  @property({ type: String }) value = "";

  /** True while the engine is mid-turn: toggles the submit button to an explicit "停止". */
  @property({ type: Boolean, reflect: true }) streaming = false;

  /** Disables the textarea, the attach control, and (unless streaming) the submit button. */
  @property({ type: Boolean, reflect: true }) disabled = false;

  /** Number of queued-but-not-yet-sent messages; renders a "排队 N 条" badge when > 0. */
  @property({ type: Number, attribute: "queued-count" }) queuedCount = 0;

  /** Queued messages rendered inside the compact 30px strip flush above the composer bar. */
  @property({ attribute: false }) queuedItems: readonly ComposerQueueItem[] = [];

  /** Active send-key preference (`"enter"` vs `"modifier-enter"`). */
  @property({ type: String, attribute: "send-key" }) sendKey: SendKeyPreference = "enter";

  /** Optional attachment tray model; empty (default) renders no `<metre-attachment-tray>`. */
  @property({ attribute: false }) attachments: AttachmentModel = INITIAL_ATTACHMENT_MODEL;

  /** Optional quoted-reply state; null (default) renders no `<metre-quote-reply-pill>`. */
  @property({ attribute: false }) quotedReply: QuoteReplyState = NO_QUOTED_REPLY;

  /** Optional slash-command set; empty (default) means the slash menu never opens. */
  @property({ attribute: false }) slashCommands: readonly SlashCommand[] = [];

  /** Internal slash-menu state; derives from `value` + `slashCommands`, not host-settable. */
  @state() private slashMenu: SlashMenuState = CLOSED_SLASH_MENU_STATE;

  /**
   * One-shot guard: set when a selection (Enter or `slash-select`) fills the draft with
   * `/<id> ` and closes the menu, so the very next `willUpdate` -- triggered by that same
   * value write -- does not immediately reopen the menu just because the filled text still
   * starts with "/". Consumed (reset) on first use; unrelated to later, separate edits.
   */
  private suppressSlashMenuSync = false;
  private escArmedAt: number | null = null;

  static override styles = css`
    :host {
      display: block;
      width: 100%;
      box-sizing: border-box;
      font-family: var(--metre-sans);
      color: var(--metre-text);
    }
    .bar {
      display: flex;
      flex-direction: column;
      gap: 8px;
      box-sizing: border-box;
      padding: 10px 12px;
      border: 1px solid var(--metre-line-strong);
      border-radius: 10px;
      background: var(--metre-surface);
      transition: border-color var(--motion-fast, 150ms) ease;
    }
    .bar:focus-within {
      border-color: var(--metre-accent);
    }
    .bar--with-queue {
      border-top-left-radius: 0;
      border-top-right-radius: 0;
    }
    .attachments ::slotted(*) {
      display: inline-flex;
    }
    .input {
      width: 100%;
      box-sizing: border-box;
      resize: none;
      border: none;
      outline: none;
      background: transparent;
      color: var(--metre-text);
      font: inherit;
      font-size: 14px;
      line-height: 1.5;
      max-height: 160px;
      overflow-y: auto;
      padding: 4px 2px;
    }
    .input::placeholder {
      color: var(--metre-muted);
    }
    .input:disabled {
      opacity: 0.6;
      cursor: not-allowed;
    }
    .toolbar {
      display: flex;
      align-items: center;
      gap: 8px;
    }
    .leading {
      display: flex;
      align-items: center;
      gap: 6px;
      flex: 1 1 auto;
      min-width: 0;
      overflow: hidden;
    }
    .trailing {
      display: flex;
      align-items: center;
      gap: 8px;
      flex: none;
      margin-left: auto;
    }
    .queued-badge {
      flex: none;
      font-size: 12px;
      color: var(--metre-muted);
      white-space: nowrap;
    }
    .tempo {
      display: flex;
      align-items: center;
    }
    .file-input {
      position: absolute;
      width: 1px;
      height: 1px;
      opacity: 0;
      overflow: hidden;
      pointer-events: none;
    }
    button {
      font: inherit;
      cursor: pointer;
      transition:
        color var(--motion-fast, 150ms) ease,
        border-color var(--motion-fast, 150ms) ease,
        background-color var(--motion-fast, 150ms) ease;
    }
    button:disabled {
      cursor: not-allowed;
      opacity: 0.45;
    }
    .attach {
      flex: none;
      box-sizing: border-box;
      min-height: 28px;
      min-width: 28px;
      padding: 0 8px;
      border: 1px solid var(--metre-line);
      border-radius: 6px;
      background: transparent;
      color: var(--metre-muted);
      font-size: 12px;
    }
    .attach:hover:not(:disabled) {
      color: var(--metre-accent);
      border-color: var(--metre-accent);
    }
    .submit {
      flex: none;
      box-sizing: border-box;
      min-height: 32px;
      min-width: 64px;
      padding: 0 14px;
      border: 1px solid transparent;
      border-radius: 999px;
      background: var(--metre-accent);
      color: var(--metre-surface);
      font-size: 13px;
    }
    .submit:disabled {
      background: var(--metre-line-strong);
      color: var(--metre-muted);
    }
    .submit.stop {
      background: transparent;
      border-color: var(--metre-line-strong);
      color: var(--metre-text);
    }
    .submit.stop:hover:not(:disabled) {
      border-color: var(--metre-accent);
      color: var(--metre-accent);
    }
    .enqueue {
      flex: none;
      box-sizing: border-box;
      min-height: 28px;
      padding: 0 10px;
      border: 1px solid var(--metre-accent);
      border-radius: 999px;
      background: transparent;
      color: var(--metre-accent);
      font-size: 12px;
    }
    .enqueue:hover:not(:disabled) {
      background: var(--metre-accent-soft);
    }
    :host([data-reduce-motion]) .bar,
    :host([data-reduce-motion]) button {
      transition: none;
    }
    @media (prefers-reduced-motion: reduce) {
      .bar,
      button {
        transition: none;
      }
    }
    @media (prefers-contrast: more) {
      .bar,
      .submit,
      .attach {
        outline: 1px solid var(--metre-text);
        outline-offset: 1px;
      }
    }
  `;

  protected override willUpdate(changed: PropertyValues<this>): void {
    if (changed.has("streaming")) {
      this.escArmedAt = null;
    }
    if (changed.has("value") || changed.has("slashCommands")) {
      if (this.suppressSlashMenuSync) {
        this.suppressSlashMenuSync = false;
      } else {
        this.syncSlashMenuWithValue();
      }
    }
  }

  protected override updated(changed: PropertyValues<this>): void {
    if (changed.has("value")) {
      this.autosize();
    }
  }

  private autosize(): void {
    const el = this.renderRoot.querySelector<HTMLTextAreaElement>(".input");
    if (!el) {
      return;
    }
    el.style.height = "auto";
    const next = Math.min(el.scrollHeight, MAX_TEXTAREA_HEIGHT_PX);
    el.style.height = `${next}px`;
  }

  /** Opens/updates or closes the slash menu to match the current draft + command set.
   * Only active while the user is still typing the command token itself (no whitespace yet),
   * so entering arguments like `/help foo` after selecting a command never re-opens the menu. */
  private syncSlashMenuWithValue(): void {
    if (this.slashCommands.length > 0 && this.value.startsWith("/") && !/\s/.test(this.value)) {
      const query = this.value.slice(1);
      this.slashMenu = setSlashMenuQueryPure(
        this.slashMenu.isOpen ? this.slashMenu : openSlashMenuPure(),
        query,
      );
      return;
    }
    if (this.slashMenu.isOpen) {
      this.slashMenu = closeSlashMenuPure();
    }
  }

  private visibleSlashCommands(): readonly SlashCommand[] {
    return filterSlashCommandsPure(this.slashCommands, this.slashMenu.query);
  }

  override render(): TemplateResult {
    const hasContent = this.value.trim().length > 0 || this.attachments.entries.length > 0;
    const submitDisabled = !this.streaming && (this.disabled || !hasContent);
    const effectiveQueuedCount = Math.max(this.queuedCount, this.queuedItems.length);
    const hasQueueStrip = this.queuedItems.length > 0;
    return html`
      ${hasQueueStrip
        ? html`<metre-queue-strip
            .items=${this.queuedItems}
            ?disabled=${this.disabled}
          ></metre-queue-strip>`
        : nothing}
      <div class="bar ${hasQueueStrip ? "bar--with-queue" : ""}" part="bar">
        <div class="attachments">
          <slot name="attachments"></slot>
          ${this.attachments.entries.length > 0
            ? html`<metre-attachment-tray
                .model=${this.attachments}
                @attachment-removed=${this.handleAttachmentRemoved}
              ></metre-attachment-tray>`
            : nothing}
        </div>
        ${this.quotedReply
          ? html`<metre-quote-reply-pill
              .state=${this.quotedReply}
              @quote-dismiss=${this.handleQuoteDismiss}
            ></metre-quote-reply-pill>`
          : nothing}
        <textarea
          class="input"
          .value=${this.value}
          ?disabled=${this.disabled}
          rows="1"
          placeholder="跟 Metre 说点什么…"
          aria-label="消息输入框"
          @input=${this.handleInput}
          @keydown=${this.handleKeydown}
          @paste=${this.handlePaste}
        ></textarea>
        ${this.slashMenu.isOpen
          ? html`<metre-slash-menu-view
              .state=${this.slashMenu}
              .commands=${this.slashCommands}
              @slash-select=${this.handleSlashSelect}
            ></metre-slash-menu-view>`
          : nothing}
        <div class="toolbar">
          <div class="leading"><slot name="leading"></slot></div>
          <div class="trailing">
            ${effectiveQueuedCount > 0
              ? html`<span class="queued-badge" role="status">排队 ${effectiveQueuedCount} 条</span>`
              : nothing}
            <div class="tempo"><slot name="tempo"></slot></div>
            <input
              class="file-input"
              type="file"
              multiple
              tabindex="-1"
              aria-hidden="true"
              @change=${this.handleFileChange}
            />
            <button
              type="button"
              class="attach"
              aria-label="添加附件"
              ?disabled=${this.disabled}
              @click=${this.handleAttachClick}
            >
              附件
            </button>
            ${this.streaming && hasContent && !this.disabled
              ? html`<button
                  type="button"
                  class="enqueue"
                  aria-label="加入排队"
                  @click=${this.handleEnqueueClick}
                >
                  排队
                </button>`
              : nothing}
            <button
              type="button"
              class="submit ${this.streaming ? "stop" : "send"}"
              aria-label=${this.streaming ? "停止" : "发送"}
              ?disabled=${submitDisabled}
              @click=${this.handleToggleClick}
            >
              ${this.streaming ? "停止" : "发送"}
            </button>
          </div>
        </div>
      </div>
    `;
  }

  private readonly handleInput = (event: Event): void => {
    const target = event.target as HTMLTextAreaElement;
    this.value = target.value;
    this.dispatchEvent(
      new CustomEvent<ComposerInputEventDetail>(COMPOSER_INPUT_EVENT, {
        detail: { value: this.value },
        bubbles: true,
        composed: true,
      }),
    );
  };

  private readonly handleKeydown = (event: KeyboardEvent): void => {
    if (event.defaultPrevented) {
      return;
    }
    if (this.slashMenu.isOpen && this.handleSlashMenuKeydown(event)) {
      return;
    }
    if (event.key === "Escape" && isSendableKeydownPure({ isComposing: event.isComposing, keyCode: event.keyCode })) {
      this.handleEscapeKey(event);
      return;
    }
    if (!isComposerSubmitKeydown(event, this.sendKey)) {
      return;
    }
    event.preventDefault();
    this.trySubmit();
  };

  private handleEscapeKey(event: KeyboardEvent): void {
    const action = composerEscAction(
      { runState: this.streaming ? "running" : "idle", armedAt: this.escArmedAt },
      Date.now(),
    );
    this.escArmedAt = nextEscArmedAt(action);
    if (action.kind === "stop") {
      event.preventDefault();
      this.dispatchEvent(new CustomEvent<void>(COMPOSER_ABORT_EVENT, { bubbles: true, composed: true }));
      return;
    }
    if (action.kind === "clear" && this.value.length > 0) {
      event.preventDefault();
      this.value = "";
      this.dispatchEvent(
        new CustomEvent<ComposerInputEventDetail>(COMPOSER_INPUT_EVENT, {
          detail: { value: "" },
          bubbles: true,
          composed: true,
        }),
      );
      return;
    }
    if (this.value.length === 0) {
      this.escArmedAt = null;
    }
  }

  /** Returns true when the open slash menu fully owns this keydown (caller must stop). */
  private handleSlashMenuKeydown(event: KeyboardEvent): boolean {
    if (!isSendableKeydownPure({ isComposing: event.isComposing, keyCode: event.keyCode })) {
      return false;
    }
    if (event.key === "ArrowDown") {
      event.preventDefault();
      this.slashMenu = moveSlashMenuHighlightPure(
        this.slashMenu,
        "next",
        this.visibleSlashCommands().length,
      );
      return true;
    }
    if (event.key === "ArrowUp") {
      event.preventDefault();
      this.slashMenu = moveSlashMenuHighlightPure(
        this.slashMenu,
        "previous",
        this.visibleSlashCommands().length,
      );
      return true;
    }
    if (event.key === "Escape") {
      event.preventDefault();
      this.slashMenu = closeSlashMenuPure();
      return true;
    }
    if (event.key === "Enter" && !event.shiftKey) {
      const visible = this.visibleSlashCommands();
      if (visible.length === 0) {
        return false;
      }
      const command = resolveHighlightedSlashCommandPure(this.slashMenu, visible);
      if (!command) {
        return false;
      }
      event.preventDefault();
      this.applySlashCommandSelection(command);
      return true;
    }
    return false;
  }

  /** Fills the draft with the picked command and closes the menu; never submits. */
  private applySlashCommandSelection(command: SlashCommand): void {
    this.suppressSlashMenuSync = true;
    this.value = `/${command.id} `;
    this.slashMenu = closeSlashMenuPure();
    this.dispatchEvent(
      new CustomEvent<ComposerInputEventDetail>(COMPOSER_INPUT_EVENT, {
        detail: { value: this.value },
        bubbles: true,
        composed: true,
      }),
    );
  }

  private readonly handleSlashSelect = (event: CustomEvent<{ command: SlashCommand }>): void => {
    this.applySlashCommandSelection(event.detail.command);
  };

  private trySubmit(): void {
    if (this.disabled) {
      return;
    }
    if (this.value.trim().length === 0 && this.attachments.entries.length === 0) {
      return;
    }
    this.dispatchEvent(
      new CustomEvent<ComposerSubmitEventDetail>(COMPOSER_SUBMIT_EVENT, {
        detail: { value: this.value },
        bubbles: true,
        composed: true,
      }),
    );
  }

  private readonly handleEnqueueClick = (): void => {
    this.trySubmit();
  };

  private readonly handlePaste = (event: ClipboardEvent): void => {
    if (this.disabled) {
      return;
    }
    const files = Array.from(event.clipboardData?.files ?? []);
    if (files.length === 0) {
      return;
    }
    this.dispatchEvent(
      new CustomEvent<ComposerAttachEventDetail>(COMPOSER_ATTACH_EVENT, {
        detail: { files },
        bubbles: true,
        composed: true,
      }),
    );
  };

  private readonly handleToggleClick = (): void => {
    if (this.streaming) {
      this.dispatchEvent(
        new CustomEvent<void>(COMPOSER_ABORT_EVENT, { bubbles: true, composed: true }),
      );
      return;
    }
    this.trySubmit();
  };

  private readonly handleAttachClick = (): void => {
    const input = this.renderRoot.querySelector<HTMLInputElement>(".file-input");
    input?.click();
  };

  private readonly handleFileChange = (event: Event): void => {
    const input = event.target as HTMLInputElement;
    const files = Array.from(input.files ?? []);
    input.value = "";
    if (files.length === 0) {
      return;
    }
    this.dispatchEvent(
      new CustomEvent<ComposerAttachEventDetail>(COMPOSER_ATTACH_EVENT, {
        detail: { files },
        bubbles: true,
        composed: true,
      }),
    );
  };

  private readonly handleAttachmentRemoved = (
    event: CustomEvent<AttachmentRemovedEventDetail>,
  ): void => {
    this.dispatchEvent(
      new CustomEvent<ComposerAttachmentRemoveEventDetail>(COMPOSER_ATTACHMENT_REMOVE_EVENT, {
        detail: { id: event.detail.id },
        bubbles: true,
        composed: true,
      }),
    );
  };

  private readonly handleQuoteDismiss = (): void => {
    this.dispatchEvent(
      new CustomEvent<void>(COMPOSER_QUOTE_CLEAR_EVENT, { bubbles: true, composed: true }),
    );
  };
}

declare global {
  interface HTMLElementTagNameMap {
    "metre-composer-bar": MetreComposerBar;
  }
}
