// K8-3 PR-3: Metre 锁屏门禁 —— 整像素幕布 + 密码表单 + 冷却倒计时。
// 是对 Super Pinkie 注入脚本 `laolao-metre-lock.js`（buildLockCard/showPrompt/
// showDockCurtain 三个分支的共享表单逻辑）的 Lit 重写，只承接其“卡片”部分：
// 是否在顶层 metre-app.ts 挂载、何时触发重新查状态/退出 Metre 上下文等宿主
// 决策均不属于本模块（kx13 本轮边界明确禁止接入 metre-app.ts），留给后续 PR 连接。
//
// 设计契约：
//  - 零品牌词、零 `!important`、零新 MutationObserver（计时器用 setInterval，不观察 DOM）。
//  - z-index 对齐 K8-3-FRONTEND-DESIGN.md §4 §6 的层级表：锁屏幕布处于最高层 `300`
//    （在审批 Modal 的 `200` 之上）。
//  - 只消费 MetreLockController 产出的纯投影，组件自身不拼装锁状态转换逻辑。
//  - `dismissible` 控制是否允许 Esc / 点击幕布取消（对应原脚本的 showPrompt 可取消分支）；
//    未传 `onCancel` 或 `dismissible=false` 时行为对齐 showDockCurtain（不可取消）。
//  - 密码输入框本身不持久化、不打印、不写入任何存储；仅通过 controller.unlock() 一次性传输。

import { LitElement, css, html, nothing, type TemplateResult } from "lit";
import { customElement, property, state } from "lit/decorators.js";
import { isImeEvent } from "../../a11y/shortcut-router.js";
import type { MetreLockController, MetreLockStatus, MetreUnlockCode } from "./metre-lock-controller.ts";

function formatWaitLabel(ms: number): string {
  const totalSec = Math.max(1, Math.ceil(Math.max(0, ms) / 1000));
  const hours = Math.floor(totalSec / 3600);
  const minutes = Math.floor((totalSec % 3600) / 60);
  const seconds = totalSec % 60;
  if (hours > 0) {
    return `${hours} 小时 ${minutes} 分 ${seconds} 秒`;
  }
  if (minutes > 0) {
    return `${minutes} 分 ${seconds} 秒`;
  }
  return `${seconds} 秒`;
}

function describeUnlockFailure(
  code: MetreUnlockCode | undefined,
  error: string | undefined,
  remainingAttempts: number | undefined,
): string {
  if (code === "NOT_CONFIGURED") {
    return error || "当前正式版还没有设置开发者密码。";
  }
  const suffix =
    typeof remainingAttempts === "number" && Number.isFinite(remainingAttempts) && remainingAttempts > 0
      ? `（连续错 5 次需等待 10 分钟，还剩 ${remainingAttempts} 次）`
      : "";
  return `${error || "开发者密码不正确。"}${suffix}`;
}

export { formatWaitLabel };

@customElement("metre-lock-gate")
export class MetreLockGate extends LitElement {
  @property({ attribute: false }) status: MetreLockStatus | null = null;
  @property({ attribute: false }) controller: MetreLockController | null = null;
  @property({ attribute: false }) onUnlocked: (() => void) | null = null;
  @property({ attribute: false }) onCancel: (() => void) | null = null;
  @property({ type: Boolean }) dismissible = true;
  @property({ type: String }) cancelLabel = "取消";

  @state() private secretDraft = "";
  @state() private busy = false;
  @state() private errorMessage = "";
  @state() private localLockedUntil = 0;
  @state() private nowMs = Date.now();

  private lastStatusRef: MetreLockStatus | null = null;
  private wasOpen = false;
  private focusPending = false;
  private tickHandle: ReturnType<typeof setInterval> | undefined;

  static override styles = css`
    :host {
      display: contents;
    }
    .lock-gate__backdrop {
      position: fixed;
      inset: 0;
      z-index: 300;
      display: grid;
      place-items: center;
      background: var(--metre-bg);
    }
    .lock-gate__dialog {
      width: min(400px, 100%);
      box-sizing: border-box;
      /* --metre-line is ~1.2:1 on --metre-bg; line-strong keeps the card edge >= 3:1 day and night. */
      border: 1px solid var(--metre-line-strong);
      border-radius: 16px;
      background: var(--metre-card);
      color: var(--metre-text);
      box-shadow: 0 22px 56px rgba(27, 26, 24, 0.16);
      padding: 24px 26px 22px;
      display: flex;
      flex-direction: column;
      gap: 12px;
    }
    .lock-gate__title {
      font-size: 16px;
      font-weight: 600;
      margin: 0;
    }
    .lock-gate__input {
      box-sizing: border-box;
      width: 100%;
      border: 1px solid var(--metre-line-strong);
      border-radius: 10px;
      background: var(--metre-bg);
      color: var(--metre-text);
      padding: 10px 12px;
      font: inherit;
    }
    .lock-gate__input::placeholder {
      color: var(--metre-muted);
    }
    .lock-gate__input:disabled {
      opacity: 0.6;
    }
    .lock-gate__error {
      font-size: 12px;
      color: var(--metre-danger);
      min-height: 16px;
      margin: 0;
    }
    .lock-gate__actions {
      display: flex;
      gap: 8px;
      justify-content: flex-end;
    }
    button.lock-gate__btn {
      border: 1px solid var(--metre-line-strong);
      background: var(--metre-card);
      color: var(--metre-text);
      border-radius: 10px;
      padding: 9px 16px;
      font: inherit;
      cursor: pointer;
    }
    button.lock-gate__btn:disabled {
      opacity: 0.5;
      cursor: default;
    }
    button.lock-gate__btn--primary {
      border-color: var(--metre-accent);
      background: var(--metre-accent);
      color: var(--metre-card);
    }
  `;

  private unlockAttempt = 0;
  private lastController: MetreLockController | null = null;

  private invalidateUnlock(): void {
    this.unlockAttempt++;
    this.busy = false;
    this.secretDraft = "";
    this.errorMessage = "";
  }

  override disconnectedCallback(): void {
    this.invalidateUnlock();
    super.disconnectedCallback();
    this.stopTimer();
  }

  override willUpdate(): void {
    if (this.status !== this.lastStatusRef) {
      this.lastStatusRef = this.status;
      this.localLockedUntil = this.status?.lockedUntil ?? 0;
    }
    const isOpen = this.status?.locked === true;
    if (this.controller !== this.lastController || (!isOpen && this.wasOpen)) {
      this.invalidateUnlock();
      this.lastController = this.controller;
    }
    if (isOpen && !this.wasOpen) {
      this.focusPending = true;
      this.secretDraft = "";
      this.errorMessage = "";
    }
    this.wasOpen = isOpen;
  }

  override updated(): void {
    this.syncTimer();
    if (this.focusPending) {
      const input = this.renderRoot.querySelector<HTMLInputElement>(".lock-gate__input");
      if (input && !input.disabled) {
        input.focus();
        this.focusPending = false;
      }
    }
  }

  private get configured(): boolean {
    return this.status?.configured !== false;
  }

  private get remainingMs(): number {
    return this.localLockedUntil > this.nowMs ? this.localLockedUntil - this.nowMs : 0;
  }

  private syncTimer(): void {
    const needsTimer = this.status?.locked === true && this.remainingMs > 0;
    if (needsTimer && !this.tickHandle) {
      this.tickHandle = setInterval(() => {
        this.nowMs = Date.now();
      }, 1000);
    } else if (!needsTimer) {
      this.stopTimer();
    }
  }

  private stopTimer(): void {
    if (this.tickHandle) {
      clearInterval(this.tickHandle);
      this.tickHandle = undefined;
    }
  }

  override render(): TemplateResult {
    if (this.status?.locked !== true) {
      return html``;
    }
    return html`
      <div
        class="lock-gate__backdrop"
        @pointerdown=${(event: PointerEvent) => {
          if (event.target === event.currentTarget) {
            this.requestCancel();
          }
        }}
        @keydown=${(event: KeyboardEvent) => {
          if (event.key === "Escape" && !event.defaultPrevented && !isImeEvent(event)) {
            event.preventDefault();
            event.stopPropagation();
            this.requestCancel();
          }
        }}
      >
        <div
          class="lock-gate__dialog"
          role="dialog"
          aria-modal="true"
          aria-labelledby="metre-lock-gate-title"
        >
          <p class="lock-gate__title" id="metre-lock-gate-title">输入开发者密码解锁 Metre</p>
          <form
            @submit=${(event: Event) => {
              event.preventDefault();
              void this.submit();
            }}
          >
            <input
              class="lock-gate__input"
              type="password"
              autocomplete="current-password"
              placeholder="输入开发者密码"
              aria-label="开发者密码"
              .value=${this.secretDraft}
              ?disabled=${!this.configured || this.busy || this.remainingMs > 0}
              @input=${(event: Event) => {
                this.secretDraft = (event.target as HTMLInputElement).value;
              }}
            />
            <p class="lock-gate__error" role="status" aria-live="polite">${this.renderStatusMessage()}</p>
            <div class="lock-gate__actions">
              ${this.dismissible
                ? html`
                    <button
                      type="button"
                      class="lock-gate__btn"
                      ?disabled=${this.busy}
                      @click=${() => this.requestCancel()}
                    >
                      ${this.cancelLabel}
                    </button>
                  `
                : nothing}
              <button
                type="submit"
                class="lock-gate__btn lock-gate__btn--primary"
                ?disabled=${!this.configured || this.busy || this.remainingMs > 0}
              >
                ${this.busy ? "验证中…" : "解锁"}
              </button>
            </div>
          </form>
        </div>
      </div>
    `;
  }

  private renderStatusMessage(): string {
    if (!this.configured) {
      return "当前正式版还没有设置开发者密码，暂时无法解锁。";
    }
    if (this.remainingMs > 0) {
      return `输错次数过多，请等 ${formatWaitLabel(this.remainingMs)} 后再试。`;
    }
    return this.errorMessage;
  }

  private requestCancel(): void {
    if (!this.dismissible || this.busy) {
      return;
    }
    this.onCancel?.();
  }

  private async submit(): Promise<void> {
    // A form event can arrive after the host changes context but before Lit rerenders.
    if (!this.isConnected || !this.status?.locked || this.controller !== this.lastController) {
      return;
    }
    if (this.busy || !this.configured || this.remainingMs > 0 || !this.controller) {
      return;
    }
    const secret = this.secretDraft.trim();
    if (!secret) {
      this.errorMessage = "请输入开发者密码。";
      return;
    }
    const attempt = ++this.unlockAttempt;
    const controller = this.controller;
    this.busy = true;
    this.errorMessage = "";
    try {
      const result = await controller.unlock(secret);
      if (attempt !== this.unlockAttempt || controller !== this.controller || !this.status?.locked) {
        return;
      }
      if (result.ok) {
        this.stopTimer();
        this.secretDraft = "";
        this.onUnlocked?.();
        return;
      }
      this.localLockedUntil = result.lockedUntil;
      this.errorMessage = describeUnlockFailure(result.code, result.error, result.remainingAttempts);
      this.secretDraft = "";
    } finally {
      if (attempt === this.unlockAttempt) {
        this.busy = false;
        this.syncTimer();
        this.focusPending = this.remainingMs <= 0;
      }
    }
  }
}
