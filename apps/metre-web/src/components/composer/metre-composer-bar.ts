/**
 * K8-3 composer 输入栏 Lit 视图组件（`<metre-composer-bar>`）：多行自适应输入框 + 附件/
 * 左侧工具/节拍档位三个插槽 + 排队计数徽标 + 发送/中止切换按钮。
 *
 * 纯展示 + 事件派发组件：不持有 composer 的队列/附件/引擎菜单等业务状态，那些状态机都
 * 已在 `composer-controls.ts`（发送/双 Esc/IME 守卫）与 `composer-tempo.ts`（节拍档位）
 * 落地，并由 `../controllers/composer-controller.ts` 收拢成单一入口；本组件只复用
 * `composer-controls.ts` 的 `isSendableKeydown` 纯函数判断「这是不是一次真实的 Enter 提
 * 交」，剩下的输入框/插槽/按钮渲染与事件派发是这个文件自己的事。
 *
 * 不引入 `metre-tempo-chip.ts`（避免与并行的 `kx10` 线冲突）——节拍档位通过
 * `slot="tempo"` 由上层组合传入；引擎/模型/权限芯片同理通过 `slot="leading"` 组合。
 *
 * Scope note: 本文件与其测试是这个 PR 的全部范围，不接入 `metre-app.ts` / `main.ts` /
 * `tokens.css` / `composer-controls.ts`——接线是后续 K8-3 PR 的事。
 */
import { LitElement, css, html, nothing, type PropertyValues, type TemplateResult } from "lit";
import { customElement, property } from "lit/decorators.js";
import { isSendableKeydown as isSendableKeydownPure } from "./composer-controls.ts";

/** Fired on every keystroke in the textarea, with the live draft text. */
export const COMPOSER_INPUT_EVENT = "metre-composer-input";
/** Fired when the user submits a non-empty draft (Enter, or clicking "发送"). */
export const COMPOSER_SUBMIT_EVENT = "metre-composer-submit";
/** Fired when the user clicks "停止" while `streaming` is true. */
export const COMPOSER_ABORT_EVENT = "metre-composer-abort";
/** Fired when the user picks one or more files via the attach control. */
export const COMPOSER_ATTACH_EVENT = "metre-composer-attach";

export interface ComposerInputEventDetail {
  readonly value: string;
}

export interface ComposerSubmitEventDetail {
  readonly value: string;
}

export interface ComposerAttachEventDetail {
  readonly files: readonly File[];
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

  override render(): TemplateResult {
    const hasText = this.value.trim().length > 0;
    const submitDisabled = !this.streaming && (this.disabled || !hasText);
    return html`
      <div class="bar" part="bar">
        <div class="attachments"><slot name="attachments"></slot></div>
        <textarea
          class="input"
          .value=${this.value}
          ?disabled=${this.disabled}
          rows="1"
          placeholder="跟 Metre 说点什么…"
          aria-label="消息输入框"
          @input=${this.handleInput}
          @keydown=${this.handleKeydown}
        ></textarea>
        <div class="toolbar">
          <div class="leading"><slot name="leading"></slot></div>
          <div class="trailing">
            ${this.queuedCount > 0
              ? html`<span class="queued-badge" role="status">排队 ${this.queuedCount} 条</span>`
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
    if (event.key !== "Enter" || event.shiftKey) {
      return;
    }
    if (!isSendableKeydownPure({ isComposing: event.isComposing, keyCode: event.keyCode })) {
      return;
    }
    event.preventDefault();
    this.trySubmit();
  };

  private trySubmit(): void {
    if (this.disabled) {
      return;
    }
    if (this.value.trim().length === 0) {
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
}

declare global {
  interface HTMLElementTagNameMap {
    "metre-composer-bar": MetreComposerBar;
  }
}
