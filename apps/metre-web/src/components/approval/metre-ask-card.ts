// K8-3 PR-3: ask_user 提问卡 — 单选（options）+ 自填框 + 跳过。
//
// 契约依据：后端 `parseAskToolResult` 仅校验 `question: string` 与
// `options: unknown[]`（见 cle-core src/gateway/thread-runtime.ts
// ParsedAskRecord），无 multiSelect/allowFreeText 等后端强制字段；因此本卡
// 不假造多选开关——options 渲染为单选按钮列表，自填框始终可用（不依赖任何
// 未经证实的后端标志），跳过复用现有 thread.pending.cancel（与审批卡的拒绝
// 流程一致，不新增未经验证的"稍后再答"状态）。
//
// 纯展示组件：不直接发 RPC，通过 CustomEvent 把用户选择交回宿主
// （metre-approval-modal.ts），由宿主调用 ApprovalController。

import { LitElement, css, html, nothing, type TemplateResult } from "lit";
import { customElement, property, state } from "lit/decorators.js";
import { isImeEvent } from "../../a11y/shortcut-router.ts";

export interface AskAnswerDetail {
  readonly answer: string;
}

@customElement("metre-ask-card")
export class MetreAskCard extends LitElement {
  @property({ type: String }) question = "";
  @property({ type: Array }) options: readonly string[] = [];
  @property({ type: Boolean }) busy = false;

  @state() private freeTextDraft = "";

  static override styles = css`
    :host {
      display: block;
      box-sizing: border-box;
      padding: 12px;
      border: 1px solid var(--metre-line);
      border-radius: 12px;
      background: var(--metre-card);
      color: var(--metre-text);
      box-shadow: 0 1px 2px rgba(27, 26, 24, 0.04);
      font-family: var(--metre-sans);
    }
    .ask-card__question {
      font-size: 13px;
      line-height: 1.5;
      white-space: pre-wrap;
      word-break: break-word;
      margin-bottom: 8px;
      color: var(--metre-text);
    }
    .ask-card__options {
      display: flex;
      flex-direction: column;
      gap: 6px;
      margin-bottom: 8px;
    }
    button.ask-card__option {
      text-align: left;
      border: 1px solid var(--metre-line);
      background: var(--metre-card);
      color: var(--metre-text);
      border-radius: 10px;
      padding: 8px 12px;
      font: inherit;
      cursor: pointer;
      transition:
        border-color var(--motion-fast, 160ms) ease,
        background-color var(--motion-fast, 160ms) ease,
        color var(--motion-fast, 160ms) ease;
    }
    button.ask-card__option:hover:not(:disabled) {
      background: var(--metre-accent-soft);
      border-color: var(--metre-accent);
      color: var(--metre-accent);
    }
    button.ask-card__option:focus-visible {
      outline: 2px solid var(--metre-accent);
      outline-offset: 2px;
    }
    button.ask-card__option:disabled {
      opacity: 0.55;
      cursor: default;
    }
    .ask-card__freetext {
      display: flex;
      gap: 6px;
      margin-bottom: 8px;
    }
    .ask-card__freetext-input {
      flex: 1 1 auto;
      box-sizing: border-box;
      border: 1px solid var(--metre-line);
      border-radius: 10px;
      background: var(--metre-card);
      color: var(--metre-text);
      padding: 6px 10px;
      font: inherit;
      transition: border-color var(--motion-fast, 160ms) ease;
    }
    .ask-card__freetext-input::placeholder {
      color: var(--metre-muted);
    }
    .ask-card__freetext-input:hover:not(:disabled),
    .ask-card__freetext-input:focus {
      border-color: var(--metre-accent);
    }
    .ask-card__freetext-input:disabled {
      opacity: 0.55;
      cursor: default;
    }
    .ask-card__actions {
      display: flex;
      justify-content: flex-end;
      gap: 8px;
    }
    button.ask-card__btn {
      border: 1px solid var(--metre-line);
      background: var(--metre-card);
      color: var(--metre-text);
      border-radius: 999px;
      padding: 6px 14px;
      font: inherit;
      cursor: pointer;
      transition:
        border-color var(--motion-fast, 160ms) ease,
        background-color var(--motion-fast, 160ms) ease,
        color var(--motion-fast, 160ms) ease;
    }
    button.ask-card__btn:hover:not(:disabled) {
      background: var(--metre-sidebar-hover);
      border-color: var(--metre-line-strong);
    }
    button.ask-card__btn:focus-visible {
      outline: 2px solid var(--metre-accent);
      outline-offset: 2px;
    }
    button.ask-card__btn:disabled {
      opacity: 0.55;
      cursor: default;
    }
    button.ask-card__btn--primary {
      border-color: var(--metre-accent);
      background: var(--metre-accent);
      color: var(--metre-card);
    }
    button.ask-card__btn--primary:hover:not(:disabled) {
      background: var(--metre-accent);
      border-color: var(--metre-accent);
      color: var(--metre-card);
    }
  `;

  override render(): TemplateResult {
    return html`
      <div class="ask-card__question">${this.question}</div>
      ${this.options.length > 0
        ? html`
            <div class="ask-card__options" role="group" aria-label="可选答案">
              ${this.options.map(
                (option) => html`
                  <button
                    type="button"
                    class="ask-card__option"
                    ?disabled=${this.busy}
                    @click=${() => this.emitAnswer(option)}
                  >
                    ${option}
                  </button>
                `,
              )}
            </div>
          `
        : nothing}
      <div class="ask-card__freetext">
        <input
          class="ask-card__freetext-input"
          type="text"
          placeholder="自填答案"
          .value=${this.freeTextDraft}
          ?disabled=${this.busy}
          @input=${(event: Event) => {
            this.freeTextDraft = (event.target as HTMLInputElement).value;
          }}
          @keydown=${(event: KeyboardEvent) => {
            if (event.defaultPrevented || event.repeat || isImeEvent(event)) {
              return;
            }
            if (event.key === "Enter" && this.freeTextDraft.trim()) {
              this.emitAnswer(this.freeTextDraft.trim());
            }
          }}
        />
        <button
          type="button"
          class="ask-card__btn ask-card__btn--primary"
          ?disabled=${this.busy || !this.freeTextDraft.trim()}
          @click=${() => this.emitAnswer(this.freeTextDraft.trim())}
        >
          提交
        </button>
      </div>
      <div class="ask-card__actions">
        <button
          type="button"
          class="ask-card__btn"
          ?disabled=${this.busy}
          @click=${() => {
            if (!this.busy) {
              this.dispatchEvent(new CustomEvent("ask-skip", { bubbles: true, composed: true }));
            }
          }}
        >
          跳过
        </button>
      </div>
    `;
  }

  private emitAnswer(answer: string): void {
    if (this.busy || !answer) {
      return;
    }
    // A host handling an async submission can defer clearing until the RPC succeeds.
    const clearImmediately = this.dispatchEvent(
      new CustomEvent<AskAnswerDetail>("ask-answer", {
        detail: { answer },
        cancelable: true,
        bubbles: true,
        composed: true,
      }),
    );
    if (clearImmediately) {
      this.clearDraft();
    }
  }

  clearDraft(): void {
    this.freeTextDraft = "";
  }
}
