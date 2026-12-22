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
 * [kx9] 1:1 视觉还原 Lane C 补充（对照真机基线图 `metre-board-{day,night}.png`）：
 * 整条输入栏从满宽丑陋方框改为居中最大宽 760px 的圆角悬浮白卡（夜间深卡），上方
 * 贴一条像素音乐厅剪影 + 像素黑猫（纯展示，来自新增的 `../stage/metre-concert-art.ts`，
 * 本文件不画一个像素，只挂载两个现成元素）；卡片下方新增一条独立的精致控制条——
 * Baton / Virtuoso 模式切换胶囊（本组件自行持有选中态并派发
 * `metre-orchestration-mode`，不接业务状态机，和 `slashMenu` 的自持有模式一致）、
 * `leading`/`tempo` 两个既有插槽（原来挂在输入条内，现挪到控制条里，插槽名与既有
 * 单测断言的 `slot[name="leading"]`/`slot[name="tempo"]` 不变）、排队徽标（原位置
 * 不变的展示内容，只是外层容器换了地方）、用量环 + 在线状态点（纯展示，由
 * `usageRatio`/`connectionState` 两个可选属性驱动，默认不画任何动态数据）、以及
 * `···` 更多按钮（只派发 `metre-composer-more`，不自带菜单——打开什么菜单是调用方
 * 的业务决定，不是这个纯展示组件该管的事）。输入条内新增一个可选的斜体节奏提示
 * 文案（`hintLabel`，默认空串不渲染），位置在送出圆按钮左侧，是展示文案，不是节拍
 * 档位本身（节拍档位仍然是下方控制条里的 `tempo` 插槽）。
 *
 * Scope note: 本文件与其测试、以及新增的纯像素模块 `../stage/metre-concert-art.ts`
 * 是这一轮改动的全部范围，不接入 `metre-app.ts` / `main.ts` / `tokens.css` /
 * `composer-controls.ts`。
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
import "../stage/metre-concert-art.ts";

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
/** Fired when the user switches the Baton/Virtuoso orchestration-mode pill. */
export const COMPOSER_ORCHESTRATION_MODE_EVENT = "metre-orchestration-mode";
/** Fired when the user clicks the control bar's "···" overflow button. */
export const COMPOSER_MORE_EVENT = "metre-composer-more";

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

/** Baton = 指挥分派多个子代理；Virtuoso = 一个人奏完全曲，见 `laolao-metre-brand.js`。 */
export type OrchestrationMode = "baton" | "virtuoso";

export interface ComposerOrchestrationModeEventDetail {
  readonly mode: OrchestrationMode;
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
  @property({ type: Boolean }) queuePaused = false;
  @property({ attribute: false }) queuedItems: readonly ComposerQueueItem[] = [];
  @property({ attribute: false }) queueSessionRevision = 0;

  /** Active send-key preference (`"enter"` vs `"modifier-enter"`). */
  @property({ type: String, attribute: "send-key" }) sendKey: SendKeyPreference = "enter";

  /** Optional attachment tray model; empty (default) renders no `<metre-attachment-tray>`. */
  @property({ attribute: false }) attachments: AttachmentModel = INITIAL_ATTACHMENT_MODEL;

  /** Optional quoted-reply state; null (default) renders no `<metre-quote-reply-pill>`. */
  @property({ attribute: false }) quotedReply: QuoteReplyState = NO_QUOTED_REPLY;

  /** Optional slash-command set; empty (default) means the slash menu never opens. */
  @property({ attribute: false }) slashCommands: readonly SlashCommand[] = [];

  /**
   * Optional italic hint word rendered just left of the send button (e.g. a current
   * activity tag). Purely decorative display text owned by the host; empty (default)
   * renders nothing. Not the same thing as the `tempo` slot's tempo-tier chip.
   */
  @property({ type: String, attribute: "hint-label" }) hintLabel = "";

  /**
   * Which orchestration mode's pill currently reads as selected in the control bar.
   * This component owns no dispatch/sub-agent state machine -- it only reflects the
   * caller-supplied mode and dispatches `metre-orchestration-mode` on a click, the
   * same "self-held, non-authoritative" pattern already used for `slashMenu` below.
   */
  @property({ type: String, attribute: "orchestration-mode" }) orchestrationMode: OrchestrationMode =
    "baton";

  /** Decorative usage-ring fill ratio in [0, 1]; purely visual, no live data wired here. */
  @property({ type: Number, attribute: "usage-ratio" }) usageRatio = 0;

  /** Read-only connection state supplied by the host; the offline banner handles announcements. */
  @property({ type: String, attribute: "connection-state" }) connectionState:
    | "online"
    | "offline" = "online";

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
  private pendingAttachmentFocus: Element | null = null;

  static override styles = css`
    :host {
      display: block;
      width: 100%;
      box-sizing: border-box;
      font-family: var(--metre-sans);
      color: var(--metre-text);
      /* 悬浮卡片/送出圆按钮的日夜配色定义在 tokens.css 的 :root / :root[data-theme="dark"]，
         自定义属性穿透 Shadow DOM 继承进来；WebKit/WKWebView 不支持 host-context 伪类，
         这里不再按主题重设，只在用处留日间兜底值。 */
    }
    .shell {
      display: flex;
      flex-direction: column;
      align-items: center;
      width: 100%;
      box-sizing: border-box;
    }
    .stagefx {
      width: min(100%, 760px);
      height: 36px;
      box-sizing: border-box;
      display: flex;
      align-items: flex-end;
      justify-content: center;
      position: relative;
      overflow: hidden;
      pointer-events: none;
    }
    .stagefx-hall {
      width: 60%;
      max-width: 228px;
      height: 32px;
    }
    .stagefx-cat {
      position: absolute;
      right: 14%;
      bottom: 6px;
      width: 28px;
      height: 26px;
    }
    .card {
      width: 100%;
      max-width: 760px;
      box-sizing: border-box;
      display: flex;
      flex-direction: column;
      gap: 8px;
      padding: 10px 14px;
      border: 1px solid var(--metre-composer-card-border, var(--metre-line));
      border-radius: 18px;
      background: var(--metre-composer-card-bg, #ffffff);
      box-shadow: var(--metre-composer-card-shadow, 0 2px 10px rgba(0, 0, 0, 0.05));
      transition: border-color var(--motion-fast, 150ms) ease;
    }
    .card:focus-within {
      border-color: var(--metre-accent);
    }
    /* Same column as .card / .stagefx so the strip sits flush on the card. */
    metre-queue-strip {
      width: min(100%, 760px);
    }
    .card--with-queue {
      border-top-left-radius: 0;
      border-top-right-radius: 0;
    }
    .attachments ::slotted(*) {
      display: inline-flex;
    }
    .input-row {
      display: flex;
      align-items: center;
      gap: 8px;
    }
    .tools {
      display: flex;
      align-items: center;
      gap: 4px;
      flex: none;
    }
    .input {
      flex: 1 1 auto;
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
    .hint {
      flex: none;
      font-style: italic;
      font-size: 12px;
      color: var(--metre-muted);
      white-space: nowrap;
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
      width: 34px;
      height: 34px;
      min-width: 34px;
      padding: 0;
      border: 1px solid transparent;
      border-radius: 50%;
      background: var(--metre-composer-send-bg, var(--metre-accent, #2f4bb0));
      color: var(--metre-composer-send-ink, #ffffff);
      font-size: 0;
      line-height: 0;
      display: inline-flex;
      align-items: center;
      justify-content: center;
    }
    .submit::before {
      content: "↑";
      font-size: 15px;
      line-height: 1;
    }
    .submit:disabled {
      background: var(--metre-line-strong);
      color: var(--metre-muted);
    }
    .submit.stop {
      border-radius: 10px;
      background: var(--metre-danger);
      color: var(--metre-surface);
    }
    .submit.stop::before {
      content: "■";
      font-size: 12px;
    }
    .submit.stop:hover:not(:disabled) {
      opacity: 0.85;
    }
    .control-bar {
      width: 100%;
      max-width: 760px;
      box-sizing: border-box;
      display: flex;
      align-items: center;
      /* Let whole control groups wrap in the usable composer width. The
         tablet workbench can make that width much smaller than the window. */
      flex-wrap: wrap;
      gap: 4px 14px;
      min-height: 32px;
      padding: 0 4px;
    }
    .mode-switch {
      display: inline-flex;
      align-items: center;
      gap: 2px;
      flex: none;
    }
    .mode-seg {
      border: none;
      background: transparent;
      padding: 5px 9px;
      border-radius: 7px;
      font-size: 13px;
      color: var(--metre-muted);
    }
    .mode-seg[aria-pressed="true"] {
      background: var(--metre-text);
      color: var(--metre-surface);
      font-weight: 500;
    }
    .leading {
      display: flex;
      align-items: center;
      gap: 6px;
      flex: 1 1 12rem;
      min-inline-size: min(100%, 12rem);
      flex-wrap: wrap;
      --metre-perm-chip-wrap: wrap;
      --metre-perm-label-space: nowrap;
      color: var(--metre-muted);
      font-size: 13px;
    }
    .leading slot::slotted(.compare-trigger-btn) {
      flex: none;
      white-space: nowrap;
    }
    .tempo {
      display: flex;
      align-items: center;
      flex: none;
    }
    .control-bar-trailing {
      display: flex;
      align-items: center;
      gap: 10px;
      flex: none;
      margin-left: auto;
    }
    .queued-badge {
      flex: none;
      font-size: 12px;
      color: var(--metre-muted);
      white-space: nowrap;
    }
    .usage-ring {
      flex: none;
      width: 16px;
      height: 16px;
      border-radius: 50%;
      background: conic-gradient(
        var(--metre-accent) calc(var(--metre-composer-usage-ratio, 0) * 360deg),
        var(--metre-line) 0deg
      );
    }
    .usage-label {
      flex: none;
      margin-left: -8px;
      font-size: 12px;
      font-variant-numeric: tabular-nums;
      color: var(--metre-muted);
    }
    .status-dot {
      flex: none;
      width: 8px;
      height: 8px;
      border-radius: 50%;
      background: var(--metre-v2);
    }
    .status-dot[data-state="offline"] {
      background: var(--metre-v4);
    }
    .more {
      flex: none;
      border: none;
      background: transparent;
      color: var(--metre-muted);
      padding: 0 4px;
      font-size: 14px;
      line-height: 1;
    }
    .more:hover:not(:disabled) {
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
    :host([data-reduce-motion]) .card,
    :host([data-reduce-motion]) button {
      transition: none;
    }
    @media (prefers-reduced-motion: reduce) {
      .card,
      button {
        transition: none;
      }
    }
    @media (prefers-contrast: more) {
      .card,
      .submit,
      .attach,
      .mode-seg[aria-pressed="true"] {
        outline: 1px solid var(--metre-text);
        outline-offset: 1px;
      }
    }
  `;

  protected override willUpdate(changed: PropertyValues<this>): void {
    // Return focus before removing the pill, only if its dismiss button still owns it.
    if (
      changed.has("quotedReply") && !this.quotedReply && !this.disabled &&
      !changed.has("queueSessionRevision") &&
      this.shadowRoot?.activeElement?.matches("metre-quote-reply-pill")
    ) {
      this.renderRoot.querySelector<HTMLTextAreaElement>(".input")?.focus({ preventScroll: true });
    }

    // The tray handles surviving neighbors itself. Only hand focus back before
    // Lit unmounts the whole tray, while the user is still on that last chip.
    const tray = this.pendingAttachmentFocus;
    this.pendingAttachmentFocus = null;
    if (
      tray &&
      this.shadowRoot?.activeElement === tray &&
      this.attachments.entries.length === 0 &&
      !this.disabled &&
      !changed.has("queueSessionRevision")
    ) {
      this.renderRoot.querySelector<HTMLTextAreaElement>(".input")?.focus({ preventScroll: true });
    }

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

  /** Focus the textarea with the caret at the end (e.g. after a draft-stash restore). */
  focusInput(): void {
    const el = this.renderRoot.querySelector<HTMLTextAreaElement>(".input");
    if (!el) {
      return;
    }
    el.focus();
    el.setSelectionRange(el.value.length, el.value.length);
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
    const usageRatio = Number.isFinite(this.usageRatio) ? Math.min(1, Math.max(0, this.usageRatio)) : 0;
    const usagePercent = Math.round(usageRatio * 100);
    const connectionText = this.connectionState === "offline" ? "连接状态：离线" : "连接状态：在线";
    return html`
      <div class="shell" part="bar">
        <div class="stagefx" aria-hidden="true">
          <metre-concert-skyline class="stagefx-hall"></metre-concert-skyline>
          <metre-concert-cat class="stagefx-cat"></metre-concert-cat>
        </div>
        ${hasQueueStrip
          ? html`<metre-queue-strip
              .items=${this.queuedItems}
              .sessionRevision=${this.queueSessionRevision}
              .paused=${this.queuePaused}
              ?disabled=${this.disabled}
            ></metre-queue-strip>`
          : nothing}
        <div class="card ${hasQueueStrip ? "card--with-queue" : ""}">
          <div class="attachments">
            <slot name="attachments"></slot>
            ${this.attachments.entries.length > 0
              ? html`<metre-attachment-tray
                  .model=${this.attachments}
                .disabled=${this.disabled}
                  @attachment-removed=${this.handleAttachmentRemoved}
                ></metre-attachment-tray>`
              : nothing}
          </div>
          ${this.quotedReply
            ? html`<metre-quote-reply-pill
                .state=${this.quotedReply}
                .disabled=${this.disabled}
                @quote-dismiss=${this.handleQuoteDismiss}
              ></metre-quote-reply-pill>`
            : nothing}
          <div class="input-row">
            <div class="tools">
              <button
                type="button"
                class="attach"
                aria-label="添加附件"
                ?disabled=${this.disabled}
                @click=${this.handleAttachClick}
              >
                附件
              </button>
            </div>
            <textarea
              class="input"
              .value=${this.value}
              ?disabled=${this.disabled}
              rows="1"
              placeholder="要做什么？"
              aria-label="消息输入框"
              @input=${this.handleInput}
              @keydown=${this.handleKeydown}
              @paste=${this.handlePaste}
            ></textarea>
            ${this.hintLabel ? html`<span class="hint">${this.hintLabel}</span>` : nothing}
            <slot name="stash"></slot>
            <input
              class="file-input"
              type="file"
              ?disabled=${this.disabled}
              multiple
              tabindex="-1"
              aria-hidden="true"
              @change=${this.handleFileChange}
            />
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
          <slot name="command-args"></slot>
          ${this.slashMenu.isOpen && !this.disabled
            ? html`<metre-slash-menu-view
                .state=${this.slashMenu}
                .commands=${this.slashCommands}
                @slash-select=${this.handleSlashSelect}
              ></metre-slash-menu-view>`
            : nothing}
        </div>
        <div class="control-bar">
          <div class="mode-switch" role="group" aria-label="指挥模式">
            <button
              type="button"
              class="mode-seg"
              aria-pressed=${this.orchestrationMode === "baton"}
              @click=${() => this.handleOrchestrationModeClick("baton")}
            >
              Baton
            </button>
            <button
              type="button"
              class="mode-seg"
              aria-pressed=${this.orchestrationMode === "virtuoso"}
              @click=${() => this.handleOrchestrationModeClick("virtuoso")}
            >
              Virtuoso
            </button>
          </div>
          <div class="leading"><slot name="leading"></slot></div>
          <div class="tempo"><slot name="tempo"></slot></div>
          <div class="control-bar-trailing">
            ${effectiveQueuedCount > 0
              ? html`<span class="queued-badge" role="status">排队 ${effectiveQueuedCount} 条</span>`
              : nothing}
            <span
              class="usage-ring"
              role="img"
              aria-label="用量 ${usagePercent}%"
              style=${`--metre-composer-usage-ratio: ${usageRatio}`}
            ></span>
            ${usageRatio > 0
              ? html`<span class="usage-label" aria-hidden="true">${usagePercent}%</span>`
              : nothing}
            <span
              class="status-dot"
              data-state=${this.connectionState}
              role="img"
              aria-label=${connectionText}
              title=${connectionText}
            ></span>
            <button type="button" class="more" aria-label="更多" @click=${this.handleMoreClick}>
              ···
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
    // A held Enter must not send again or submit the completion accepted by its first keydown.
    if (!event.repeat) {
      this.trySubmit();
    }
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
    if (this.disabled) {
      return;
    }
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
    if (this.disabled) {
      return;
    }
    const input = this.renderRoot.querySelector<HTMLInputElement>(".file-input");
    input?.click();
  };

  private readonly handleFileChange = (event: Event): void => {
    const input = event.target as HTMLInputElement;
    const files = Array.from(input.files ?? []);
    input.value = "";
    if (this.disabled || files.length === 0) {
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
    if (this.disabled) {
      return;
    }
    const focused = this.shadowRoot?.activeElement;
    const last = this.attachments.entries.length === 1 ? this.attachments.entries[0] : null;
    this.dispatchEvent(
      new CustomEvent<ComposerAttachmentRemoveEventDetail>(COMPOSER_ATTACHMENT_REMOVE_EVENT, {
        detail: { id: event.detail.id },
        bubbles: true,
        composed: true,
      }),
    );
    if (focused && focused === event.currentTarget && last?.file.id === event.detail.id) {
      // Let the owner publish its snapshot first. Expire the intent on our
      // next render even if the owner declines to remove the attachment.
      this.pendingAttachmentFocus = focused;
      this.requestUpdate();
    }
  };

  private readonly handleQuoteDismiss = (): void => {
    if (this.disabled) {
      return;
    }
    this.dispatchEvent(
      new CustomEvent<void>(COMPOSER_QUOTE_CLEAR_EVENT, { bubbles: true, composed: true }),
    );
  };

  private readonly handleOrchestrationModeClick = (mode: OrchestrationMode): void => {
    if (mode === this.orchestrationMode) {
      return;
    }
    this.orchestrationMode = mode;
    this.dispatchEvent(
      new CustomEvent<ComposerOrchestrationModeEventDetail>(COMPOSER_ORCHESTRATION_MODE_EVENT, {
        detail: { mode },
        bubbles: true,
        composed: true,
      }),
    );
  };

  private readonly handleMoreClick = (): void => {
    this.dispatchEvent(new CustomEvent<void>(COMPOSER_MORE_EVENT, { bubbles: true, composed: true }));
  };
}

declare global {
  interface HTMLElementTagNameMap {
    "metre-composer-bar": MetreComposerBar;
  }
  interface HTMLElementEventMap {
    "metre-orchestration-mode": CustomEvent<ComposerOrchestrationModeEventDetail>;
    "metre-composer-more": CustomEvent<void>;
  }
}
