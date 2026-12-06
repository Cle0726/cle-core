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
    }
    .ask-card__question {
      font-size: 13px;
      line-height: 1.5;
      white-space: pre-wrap;
      word-break: break-word;
      margin-bottom: 8px;
    }
    .ask-card__options {
      display: flex;
      flex-direction: column;
      gap: 6px;
      margin-bottom: 8px;
    }
    button.ask-card__option {
      text-align: left;
      border: 1px solid var(--metre-line-strong);
      background: var(--metre-surface);
      color: var(--metre-text);
      border-radius: 6px;
      padding: 8px 12px;
      font: inherit;
      cursor: pointer;
    }
    button.ask-card__option:hover:not(:disabled) {
      border-color: var(--metre-accent);
      color: var(--metre-accent);
    }
    button.ask-card__option:disabled {
      opacity: 0.5;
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
      border: 1px solid var(--metre-line-strong);
      border-radius: 6px;
      background: var(--metre-bg);
      color: var(--metre-text);
      padding: 6px 8px;
      font: inherit;
    }
    .ask-card__actions {
      display: flex;
      justify-content: flex-end;
      gap: 8px;
    }
    button.ask-card__btn {
      border: 1px solid var(--metre-line-strong);
      background: var(--metre-surface);
      color: var(--metre-text);
      border-radius: 6px;
      padding: 6px 14px;
      font: inherit;
      cursor: pointer;
    }
    button.ask-card__btn:disabled {
      opacity: 0.5;
      cursor: default;
    }
    button.ask-card__btn--primary {
      border-color: var(--metre-accent);
      color: var(--metre-accent);
    }
  `;

  override render(): TemplateResult {
    return html`
      <div class="ask-card__question">${this.question}</div>
      ${this.options.length > 0
        ? html`
            <div class="ask-card__options" role="list" aria-label="可选答案">
              ${this.options.map(
                (option) => html`
                  <button
                    type="button"
                    class="ask-card__option"
                    role="listitem"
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
          @click=${() => this.dispatchEvent(new CustomEvent("ask-skip", { bubbles: true, composed: true }))}
        >
          跳过
        </button>
      </div>
    `;
  }

  private emitAnswer(answer: string): void {
    if (!answer) {
      return;
    }
    this.dispatchEvent(
      new CustomEvent<AskAnswerDetail>("ask-answer", {
        detail: { answer },
        bubbles: true,
        composed: true,
      }),
    );
    this.freeTextDraft = "";
  }
}
