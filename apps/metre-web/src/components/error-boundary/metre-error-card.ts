// K8-3 §5.3 L341 follow-up: friendly Chinese error-boundary card Lit view, built on
// top of the pure classification/sanitization logic in ./error-zh-mapper.ts.
//
// This component never touches the raw `error.message`/`error.stack` directly in its
// template -- every piece of error-derived text that reaches the DOM goes through
// `mapError()` first, so a leaked stack trace, file path, or credential can never
// reach the main UI or a copy-to-clipboard action, even if the caller passes one in.
//
// Pure presentational component: no gateway/RPC access, no third-party brand names,
// no dependency on anything under `ui/src/`. Retry/home/dismiss intent is forwarded
// to the host as a `CustomEvent`; it holds no decision logic of its own. Copying the
// diagnostic code/summary is handled locally (clipboard write + local state), the
// same split `metre-code-block.ts`'s copy button uses.
//
// Scope note: wiring this component into metre-app.ts or any other host surface is
// left to that host's own PR, matching the existing scope notes on
// metre-offline-banner.ts and metre-code-block.ts.

import { LitElement, css, html, nothing, type PropertyValues, type TemplateResult } from "lit";
import { isImeEvent } from "../../a11y/shortcut-router.js";
import { customElement, property, state } from "lit/decorators.js";
import { mapError, type RawErrorInput, type UserFacingError } from "./error-zh-mapper.ts";

interface ClipboardLike {
  writeText(text: string): Promise<void>;
}

function defaultClipboard(): ClipboardLike | null {
  if (typeof navigator === "undefined" || !navigator.clipboard) {
    return null;
  }
  return navigator.clipboard;
}

type CopyState = "idle" | "copied" | "error";

const COPY_BUTTON_LABEL: Readonly<Record<CopyState, string>> = {
  idle: "复制诊断编号",
  copied: "已复制",
  error: "复制失败",
};

@customElement("metre-error-card")
export class MetreErrorCard extends LitElement {
  /** Raw error input; only ever read through `mapError()`, never rendered directly. */
  @property({ attribute: false }) error: RawErrorInput | null = null;

  /** Optional explicit diagnostic code; falls back to the classified category when absent. */
  @property({ type: String, attribute: "error-code" }) errorCode: string | null = null;

  /** Shows the "重试" action when true. */
  @property({ type: Boolean }) retryable = false;

  /** Shows the "返回主页" action when true (default). */
  @property({ type: Boolean, attribute: "allow-home" }) allowHome = true;

  /** `role="alert"` when true (default); `role="status"` for a non-fatal notice. */
  @property({ type: Boolean }) fatal = true;

  /** Caller-supplied clipboard so copy is deterministic in tests; defaults to navigator.clipboard. */
  @property({ attribute: false }) clipboard: ClipboardLike | null = defaultClipboard();

  @state() private detailsExpanded = false;

  @state() private copyState: CopyState = "idle";

  private copyRequest = 0;

  protected override willUpdate(changed: PropertyValues<this>): void {
    if (changed.has("error") || changed.has("errorCode")) {
      this.copyRequest++;
      this.copyState = "idle";
    }
  }

  static override styles = css`
    :host {
      display: block;
    }
    .error-card {
      box-sizing: border-box;
      position: relative;
      border: 1px solid var(--metre-line);
      border-left: 3px solid var(--metre-danger);
      border-radius: 12px;
      background: var(--metre-card);
      color: var(--metre-text);
      padding: 12px 36px 12px 14px;
    }
    .error-card__dismiss {
      position: absolute;
      top: 6px;
      right: 6px;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      width: 22px;
      height: 22px;
      border: none;
      border-radius: 999px;
      background: transparent;
      color: var(--metre-text);
      font-size: 16px;
      line-height: 1;
      cursor: pointer;
      padding: 0;
      transition: background var(--motion-fast, 160ms) ease, color var(--motion-fast, 160ms) ease;
    }
    .error-card__dismiss:hover {
      background: var(--metre-accent-soft);
      color: var(--metre-danger);
    }
    .error-card__title {
      font-size: 14px;
      font-weight: 600;
      color: var(--metre-danger);
      margin-bottom: 4px;
    }
    .error-card__suggestion {
      font-size: 13px;
      line-height: 1.5;
      margin-bottom: 10px;
    }
    .error-card__actions {
      display: flex;
      flex-wrap: wrap;
      gap: 8px;
    }
    button.error-card__btn {
      border: 1px solid var(--metre-line);
      background: var(--metre-card);
      color: var(--metre-text);
      border-radius: 999px;
      padding: 6px 14px;
      font: inherit;
      cursor: pointer;
      transition: border-color var(--motion-fast, 160ms) ease, color var(--motion-fast, 160ms) ease,
        background var(--motion-fast, 160ms) ease;
    }
    button.error-card__btn:hover {
      border-color: var(--metre-accent);
      color: var(--metre-accent);
    }
    button.error-card__btn--primary {
      border-color: var(--metre-accent);
      background: var(--metre-accent);
      color: var(--metre-card);
    }
    button.error-card__btn--primary:hover {
      color: var(--metre-card);
    }
    .error-card__details {
      margin-top: 10px;
      padding-top: 10px;
      border-top: 1px solid var(--metre-line);
      font-size: 12px;
      line-height: 1.5;
    }
    .error-card__diagnostic {
      margin-bottom: 4px;
    }
    .error-card__detail-text {
      word-break: break-word;
      white-space: pre-wrap;
      margin-bottom: 8px;
      color: var(--metre-text);
    }
  `;

  private get mapped(): UserFacingError {
    return mapError(this.error ?? {});
  }

  private get diagnosticCode(): string {
    return this.errorCode ?? this.mapped.category;
  }

  override render(): TemplateResult {
    const mapped = this.mapped;
    return html`
      <div class="error-card" role=${this.fatal ? "alert" : "status"} data-category=${mapped.category}>
        <button type="button" class="error-card__dismiss" aria-label="关闭" @click=${this.handleDismiss}>
          &times;
        </button>
        <div class="error-card__title">${mapped.title}</div>
        <div class="error-card__suggestion">${mapped.suggestion}</div>
        <div class="error-card__actions">
          ${this.retryable
            ? html`
                <button
                  type="button"
                  class="error-card__btn error-card__btn--primary"
                  @click=${this.handleRetry}
                >
                  重试
                </button>
              `
            : nothing}
          ${this.allowHome
            ? html`
                <button type="button" class="error-card__btn" @click=${this.handleHome}>返回主页</button>
              `
            : nothing}
          <button
            type="button"
            class="error-card__btn"
            aria-expanded=${this.detailsExpanded ? "true" : "false"}
            @keydown=${this.handleDetailsKeydown}
            @click=${this.toggleDetails}
          >
            ${this.detailsExpanded ? "隐藏详情" : "显示详情"}
          </button>
        </div>
        ${this.detailsExpanded
          ? html`
              <div class="error-card__details" @keydown=${this.handleDetailsKeydown}>
                <div class="error-card__diagnostic">诊断编号：${this.diagnosticCode}</div>
                <div class="error-card__detail-text">${mapped.sanitizedDetail}</div>
                <button type="button" class="error-card__btn" @click=${this.handleCopy}>
                  ${COPY_BUTTON_LABEL[this.copyState]}
                </button>
              </div>
            `
          : nothing}
      </div>
    `;
  }

  private handleRetry(): void {
    this.dispatchEvent(new CustomEvent("metre-error-retry", { bubbles: true, composed: true }));
  }

  private handleHome(): void {
    this.dispatchEvent(new CustomEvent("metre-error-home", { bubbles: true, composed: true }));
  }

  private handleDismiss(): void {
    this.dispatchEvent(new CustomEvent("metre-error-dismiss", { bubbles: true, composed: true }));
  }

  private handleDetailsKeydown(event: KeyboardEvent): void {
    if (
      !this.detailsExpanded ||
      event.key !== "Escape" ||
      event.defaultPrevented ||
      isImeEvent(event)
    ) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    this.detailsExpanded = false;
    if (this.shadowRoot?.activeElement === event.target) {
      this.renderRoot
        .querySelector<HTMLButtonElement>("button[aria-expanded]")
        ?.focus({ preventScroll: true });
    }
  }

  private toggleDetails(): void {
    this.detailsExpanded = !this.detailsExpanded;
  }

  private async handleCopy(): Promise<void> {
    const request = ++this.copyRequest;
    const { clipboard, error, errorCode } = this;
    if (!clipboard) {
      this.copyState = "error";
      return;
    }
    const text = `诊断编号：${this.diagnosticCode}\n${this.mapped.sanitizedDetail}`;
    let result: CopyState = "copied";
    try {
      await clipboard.writeText(text);
    } catch {
      result = "error";
    }
    // A reused card or a newer click owns the label, regardless of completion order.
    if (request === this.copyRequest && error === this.error && errorCode === this.errorCode) {
      this.copyState = result;
    }
  }
}
