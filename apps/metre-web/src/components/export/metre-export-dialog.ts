// K8-3 补齐「会话导出对话框」 Lit 视图（仅封装 ./{session-export,redact,deep-redact,filename}.ts
// 已有的纯函数能力，零新增导出能力）。与本目录其他文件一样是纯展示/交互层：
// 本组件不做任何 I/O（不写文件、不触发下载），导出结果仅通过 `metre-export-confirm`
// CustomEvent 交付给主机，由主机自行决定如何保存（未接入 `metre-app.ts`/`main.ts`，与
// memory-editor/shortcuts-help 的相同范围约定）。
//
// 设计契约：
//  - 敏感信息脱敏始终强制开启。`session-export.ts` 的 `exportSession()` 对 markdown/json 两种格式
//    都是无条件调用 `redactSensitiveText`/`deepRedactValue` 的，本组件不引入、也不暂支持任何绕过
//    脱敏的原始导出路径——这是对 #847/#170/#173（见 deep-redact.ts 注释）教训的延续。因此左侧
//    「脱敏」复选框默认勾选且处于禁用状态，只是向用户说明当前保护已强制开启，不是
//    一个可关闭的开关。
//  - 命中计数是提示，不是安全边界：`countRedactionHits()` 只扫描已脱敏的安全文本，寻找
//    `redact.ts` 的 `maskToken`/`redactPemBlock` 会留下的固定认标，从不触摸脱敏前的文本。
//
// Scope note: this file and its test are the full extent of this PR -- not wired into
// metre-app.ts, main.ts, or any export/ host surface here.

import { LitElement, css, html, nothing, type TemplateResult } from "lit";
import { customElement, property, state } from "lit/decorators.js";
import type { ThreadTurnItem } from "../../state/thread-store.js";
import { sanitizeExportFilename } from "./filename.js";
import { exportSession, type ExportFormat } from "./session-export.js";

export interface ExportConfirmDetail {
  readonly format: ExportFormat;
  readonly redacted: true;
  readonly filename: string;
  readonly content: string;
}

const PEM_REDACTED_MARKER = "...redacted...";
const MASKED_SHORT_TOKEN_RE = /\*\*\*/g;
const MASKED_LONG_TOKEN_RE = /\b[A-Za-z0-9+/=_.-]{4}\.\.\.[A-Za-z0-9+/=_.-]{4}\b/g;

/**
 * Counts masking markers already present in redacted export content. Never inspects
 * pre-redaction text -- scans only the safe output `redactSensitiveText`/`deepRedactValue`
 * already produced, looking for the deterministic shapes `maskToken`/`redactPemBlock`
 * (redact.ts) emit: a bare "***", a `xxxx...yyyy` affix pair, or a PEM "...redacted..."
 * marker. This is a UX hint, not a security boundary -- ordinary prose that happens to
 * contain a literal "***" or a coincidental 4-char/4-char ellipsis pairing also counts.
 */
export function countRedactionHits(content: string): number {
  const pemHits = content.split(PEM_REDACTED_MARKER).length - 1;
  const shortHits = content.match(MASKED_SHORT_TOKEN_RE)?.length ?? 0;
  const longHits = content.match(MASKED_LONG_TOKEN_RE)?.length ?? 0;
  return pemHits + shortHits + longHits;
}

function extensionForFormat(format: ExportFormat): string {
  return format === "markdown" ? "md" : "json";
}

const FORMAT_LABEL: Readonly<Record<ExportFormat, string>> = Object.freeze({
  markdown: "Markdown",
  json: "JSON",
});

@customElement("metre-export-dialog")
export class MetreExportDialog extends LitElement {
  @property({ type: Boolean }) open = false;
  @property({ attribute: false }) sessionTitle = "";
  @property({ attribute: false }) threadId = "";
  @property({ attribute: false }) items: readonly ThreadTurnItem[] = [];

  @state() private format: ExportFormat = "markdown";

  /**
   * Always true: session-export.ts has no unredacted path, so this is rendered as a
   * disabled, checked checkbox -- surfacing the guarantee, not offering a way to defeat it.
   */
  private readonly redactionLocked = true;

  static override styles = css`
    :host {
      display: contents;
    }
    dialog.export-dialog {
      inset: 0;
      margin: auto;
      transform: none;
      border: 1px solid var(--metre-line-strong, #8f8d88);
      border-radius: 10px;
      background: var(--metre-surface, #ffffff);
      color: var(--metre-text, #1b1a18);
      padding: 0;
      width: min(440px, calc(100vw - 32px));
      box-shadow: 0 12px 32px rgba(0, 0, 0, 0.18);
    }
    dialog.export-dialog::backdrop {
      background: rgba(0, 0, 0, 0.32);
    }
    @media (prefers-reduced-motion: no-preference) {
      dialog.export-dialog[open] {
        animation: metre-export-fade-in 120ms ease-out;
      }
    }
    @keyframes metre-export-fade-in {
      from {
        opacity: 0;
      }
      to {
        opacity: 1;
      }
    }
    .export-body {
      padding: 16px;
      display: flex;
      flex-direction: column;
      gap: 12px;
    }
    h2 {
      margin: 0;
      font-size: 1.05em;
      font-family: var(--metre-sans, sans-serif);
    }
    .field {
      display: flex;
      flex-direction: column;
      gap: 4px;
      font-size: 13px;
    }
    .field-label {
      color: var(--metre-muted, #6c6860);
    }
    select.format-select {
      font: inherit;
      color: var(--metre-text, #1b1a18);
      background: var(--metre-surface, #ffffff);
      border: 1px solid var(--metre-line-strong, #8f8d88);
      border-radius: 6px;
      padding: 4px 8px;
    }
    .redact-row {
      display: flex;
      align-items: center;
      gap: 6px;
      font-size: 13px;
      color: var(--metre-muted, #6c6860);
    }
    .filename-preview {
      font-family: var(--metre-mono, monospace);
      font-size: 12px;
      color: var(--metre-text, #1b1a18);
      word-break: break-all;
    }
    .redaction-hint {
      font-size: 12px;
      color: var(--metre-muted, #6c6860);
    }
    .export-actions {
      display: flex;
      gap: 8px;
      justify-content: flex-end;
    }
    button.export-btn {
      border: 1px solid var(--metre-line-strong, #8f8d88);
      background: var(--metre-surface, #ffffff);
      color: var(--metre-text, #1b1a18);
      border-radius: 6px;
      padding: 6px 14px;
      font: inherit;
      cursor: pointer;
    }
    button.export-btn--primary {
      border-color: var(--metre-accent, #2f4bb0);
      color: var(--metre-accent, #2f4bb0);
    }
  `;

  override updated(changed: Map<string, unknown>): void {
    if (!changed.has("open")) {
      return;
    }
    const dialog = this.renderRoot.querySelector<HTMLDialogElement>("dialog.export-dialog");
    if (!dialog) {
      return;
    }
    // jsdom (used by this repo's component tests) does not implement
    // HTMLDialogElement.showModal()/close(); fall back to toggling the `open`
    // attribute directly there so tests exercise real markup instead of a mock.
    if (this.open && !dialog.open) {
      if (typeof dialog.showModal === "function") {
        dialog.showModal();
      } else {
        dialog.setAttribute("open", "");
      }
    } else if (!this.open && dialog.open) {
      if (typeof dialog.close === "function") {
        dialog.close();
      } else {
        dialog.removeAttribute("open");
      }
    }
  }

  private requestClose(): void {
    this.dispatchEvent(new CustomEvent("metre-export-close", { bubbles: true, composed: true }));
  }

  private handleDialogKeydown(event: KeyboardEvent): void {
    // Native <dialog> fires a cancel event for Escape once shown via showModal(); jsdom
    // (no showModal) never reaches that path, so handle Escape directly here too -- both
    // routes converge on the same requestClose().
    if (event.key === "Escape") {
      event.preventDefault();
      this.requestClose();
    }
  }

  private handleDialogCancel(event: Event): void {
    event.preventDefault();
    this.requestClose();
  }

  private handleFormatChange(event: Event): void {
    const value = (event.target as HTMLSelectElement).value;
    this.format = value === "json" ? "json" : "markdown";
  }

  private computeFilename(): string {
    return sanitizeExportFilename(this.sessionTitle, extensionForFormat(this.format));
  }

  private handleConfirm(): void {
    const { content } = exportSession(
      { sessionTitle: this.sessionTitle, threadId: this.threadId, items: this.items },
      this.format,
    );
    const detail: ExportConfirmDetail = {
      format: this.format,
      redacted: true,
      filename: this.computeFilename(),
      content,
    };
    this.dispatchEvent(
      new CustomEvent<ExportConfirmDetail>("metre-export-confirm", {
        detail,
        bubbles: true,
        composed: true,
      }),
    );
  }

  override render(): TemplateResult | typeof nothing {
    if (!this.open) {
      return nothing;
    }
    const { content } = exportSession(
      { sessionTitle: this.sessionTitle, threadId: this.threadId, items: this.items },
      this.format,
    );
    const hitCount = countRedactionHits(content);
    return html`
      <dialog
        class="export-dialog"
        role="dialog"
        aria-modal="true"
        aria-label="导出会话"
        @keydown=${(event: KeyboardEvent) => this.handleDialogKeydown(event)}
        @cancel=${(event: Event) => this.handleDialogCancel(event)}
      >
        <div class="export-body">
          <h2>导出会话</h2>
          <label class="field">
            <span class="field-label">导出格式</span>
            <select
              class="format-select"
              .value=${this.format}
              @change=${(event: Event) => this.handleFormatChange(event)}
            >
              ${(Object.keys(FORMAT_LABEL) as ExportFormat[]).map(
                (value) => html`<option value=${value}>${FORMAT_LABEL[value]}</option>`,
              )}
            </select>
          </label>
          <label class="redact-row">
            <input type="checkbox" checked ?disabled=${this.redactionLocked} />
            <span>敏感信息脱敏（始终开启，不可关闭）</span>
          </label>
          <div class="filename-preview">${this.computeFilename()}</div>
          <div class="redaction-hint">
            ${hitCount > 0
              ? `已脱敏 ${hitCount} 处潜在敏感内容`
              : "未发现需脱敏内容"}
          </div>
          <div class="export-actions">
            <button type="button" class="export-btn" @click=${() => this.requestClose()}>
              取消
            </button>
            <button
              type="button"
              class="export-btn export-btn--primary"
              @click=${() => this.handleConfirm()}
            >
              导出
            </button>
          </div>
        </div>
      </dialog>
    `;
  }
}

declare global {
  interface HTMLElementTagNameMap {
    "metre-export-dialog": MetreExportDialog;
  }
}
