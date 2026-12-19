// Thin Lit view for a single fenced code block
// (apps/metre-web/src/components/code-block/). Pure presentational
// component: all state/formatting logic (language-label normalization,
// copy-button state machine, line/wrap toggles, overlong-code folding,
// safe HTML escaping) lives in ./code-block-state.ts, same split as
// metre-offline-banner.ts's model-vs-view convention and
// metre-shortcuts-help.ts's component-vs-controller split.
//
// Scope note: wiring this component into metre-app.ts, the markdown/chat
// message renderer, or any other host surface is left to that host's own
// PR -- matching the existing scope notes on metre-offline-banner.ts and
// shortcuts-help/metre-shortcuts-help.ts.

import { deepActiveElement } from "../../a11y/keyboard-guard.js";
import { LitElement, css, html, nothing, type PropertyValues, type TemplateResult } from "lit";
import { customElement, property, state } from "lit/decorators.js";
import {
  buildCodeClipboardHtml,
  CopyButtonController,
  DEFAULT_CODE_BLOCK_VIEW_STATE,
  foldCodeLines,
  normalizeLanguageLabel,
  splitCodeLines,
  toggleLineNumbers,
  toggleWrapLines,
  type CodeBlockViewState,
  type CopyButtonState,
} from "./code-block-state.js";

interface ClipboardLike {
  writeText(text: string): Promise<void>;
  write?(items: unknown[]): Promise<void>;
}

function defaultClipboard(): ClipboardLike | null {
  if (typeof navigator === "undefined" || !navigator.clipboard) {
    return null;
  }
  return navigator.clipboard;
}

const COPY_BUTTON_LABEL: Readonly<Record<CopyButtonState, string>> = {
  idle: "复制",
  copied: "已复制",
  error: "复制失败",
};

@customElement("metre-code-block")
export class MetreCodeBlock extends LitElement {
  @property({ type: String }) code = "";

  /** Raw fenced-block language token (e.g. "ts"); normalized for display via normalizeLanguageLabel. */
  @property({ type: String, attribute: "language" }) language: string | null = null;

  /** Caller-supplied clipboard so copy is deterministic in tests; defaults to the browser's navigator.clipboard. */
  @property({ attribute: false }) clipboard: ClipboardLike | null = defaultClipboard();

  @state() private viewState: CodeBlockViewState = DEFAULT_CODE_BLOCK_VIEW_STATE;

  @state() private copyState: CopyButtonState = "idle";

  @state() private expanded = false;

  // Clipboard writes can settle out of order or after this element is reused.
  private copyGeneration = 0;

  private readonly copyController = new CopyButtonController({
    onStateChange: (next) => {
      this.copyState = next;
    },
  });

  override disconnectedCallback(): void {
    super.disconnectedCallback();
    this.resetCopyFeedback();
  }

  protected override willUpdate(changed: PropertyValues<this>): void {
    if (changed.has("code")) {
      this.resetCopyFeedback();
    }
  }

  private resetCopyFeedback(): void {
    ++this.copyGeneration;
    this.copyController.dispose();
    this.copyState = "idle";
  }

  static override styles = css`
    :host {
      display: block;
    }
    .block {
      border: 1px solid var(--metre-line, var(--metre-border));
      border-radius: 12px;
      overflow: hidden;
      font-family: var(--metre-sans);
      color: var(--metre-text);
      background: var(--metre-card, var(--metre-surface));
      box-shadow: 0 1px 2px rgba(27, 26, 24, 0.04);
    }
    .toolbar {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      padding: 7px 12px;
      border-bottom: 1px solid var(--metre-line);
      background: var(--metre-sidebar);
      font-size: 12px;
    }
    .language-label {
      color: var(--metre-muted);
      font-family: var(--metre-mono);
      font-size: 12px;
    }
    .toolbar-actions {
      display: flex;
      align-items: center;
      gap: 6px;
    }
    .toolbar-button {
      border: 1px solid var(--metre-line);
      background: var(--metre-card);
      color: var(--metre-text);
      border-radius: 999px;
      padding: 2px 9px;
      cursor: pointer;
      font: inherit;
      font-size: 12px;
      transition: border-color var(--motion-fast, 120ms) ease;
    }
    .toolbar-button:hover {
      border-color: var(--metre-accent);
    }
    .toolbar-button[aria-pressed="true"] {
      background: var(--metre-accent-soft);
      border-color: var(--metre-accent);
      color: var(--metre-accent);
    }
    .toolbar-button[data-copy-state="copied"] {
      border-color: var(--metre-accent);
      color: var(--metre-accent);
    }
    .toolbar-button[data-copy-state="error"] {
      border-color: var(--metre-danger);
      color: var(--metre-danger);
    }
    .code-area {
      display: flex;
      overflow-x: auto;
      margin: 0;
      padding: 10px 0;
      font-family: var(--metre-mono);
      font-size: 12px;
      line-height: 1.55;
      direction: ltr;
      unicode-bidi: isolate;
    }
    .code-area.wrap {
      overflow-x: hidden;
    }
    .code-area.wrap .code-line {
      white-space: pre-wrap;
      word-break: break-word;
    }
    .line-numbers {
      flex-shrink: 0;
      text-align: right;
      padding: 0 10px;
      color: var(--metre-muted);
      user-select: none;
      border-right: 1px solid var(--metre-line);
      margin-right: 10px;
    }
    .line-number {
      display: block;
    }
    .code-lines {
      flex: 1;
      padding-right: 10px;
    }
    .code-line {
      display: block;
      white-space: pre;
    }
    .fold-footer {
      display: flex;
      justify-content: center;
      padding: 6px 0;
      border-top: 1px solid var(--metre-line);
      background: var(--metre-card, var(--metre-surface));
    }
    .fold-button {
      border: 1px solid var(--metre-line);
      background: var(--metre-card);
      color: var(--metre-accent);
      border-radius: 999px;
      cursor: pointer;
      font-size: 12px;
      padding: 2px 9px;
    }
    .fold-button:hover {
      border-color: var(--metre-accent);
    }
  `;

  private async handleCopyClick(): Promise<void> {
    const generation = ++this.copyGeneration;
    const languageLabel = normalizeLanguageLabel(this.language);
    try {
      await this.writeToClipboard(languageLabel);
    } catch {
      if (this.isConnected && generation === this.copyGeneration) {
        this.copyController.markError();
      }
      return;
    }
    if (this.isConnected && generation === this.copyGeneration) {
      this.copyController.markCopied();
    }
  }

  private async writeToClipboard(languageLabel: string): Promise<void> {
    const clipboard = this.clipboard;
    if (!clipboard) {
      throw new Error("clipboard unavailable");
    }
    if (typeof clipboard.write === "function" && typeof ClipboardItem !== "undefined") {
      const clipboardHtml = buildCodeClipboardHtml(this.code, languageLabel);
      const item = new ClipboardItem({
        "text/plain": new Blob([this.code], { type: "text/plain" }),
        "text/html": new Blob([clipboardHtml], { type: "text/html" }),
      });
      await clipboard.write([item]);
      return;
    }
    await clipboard.writeText(this.code);
  }

  private handleToggleLineNumbers(): void {
    this.viewState = toggleLineNumbers(this.viewState);
  }

  private handleToggleWrap(): void {
    this.viewState = toggleWrapLines(this.viewState);
  }

  private async handleExpandClick(): Promise<void> {
    const root = this.shadowRoot;
    const firstHidden = root?.activeElement?.matches(".fold-button")
      ? root.querySelectorAll(".code-line").length
      : null;
    this.expanded = true;
    await this.updateComplete;
    if (!this.isConnected) {
      return;
    }
    this.dispatchEvent(new CustomEvent("metre-code-lines-revealed", { bubbles: true, composed: true }));

    // Only repair focus lost with the removed button, never override a new target.
    const active = deepActiveElement(this.ownerDocument);
    if (!root || firstHidden === null || (active && active !== this && active !== this.ownerDocument.body)) {
      return;
    }
    const line = root.querySelectorAll<HTMLElement>(".code-line")[firstHidden];
    if (line) {
      line.tabIndex = -1;
      line.focus();
    }
  }

  private renderCode(): TemplateResult {
    const allLines = splitCodeLines(this.code);
    const fold = foldCodeLines(allLines, { expanded: this.expanded });
    const areaClasses = this.viewState.wrapLines ? "code-area wrap" : "code-area";
    return html`
      <pre class=${areaClasses}>${
        this.viewState.showLineNumbers
          ? html`<span class="line-numbers" aria-hidden="true">${fold.visibleLines.map(
              (_, i) => html`<span class="line-number">${i + 1}</span>`,
            )}</span>`
          : nothing
      }<code class="code-lines">${fold.visibleLines.map(
        (line) => html`<span class="code-line">${line}</span>`,
      )}</code></pre>
      ${
        fold.isFolded
          ? html`
              <div class="fold-footer">
                <button type="button" class="fold-button" @click=${() => void this.handleExpandClick()}>
                  展开剩余 ${fold.hiddenLineCount} 行
                </button>
              </div>
            `
          : nothing
      }
    `;
  }

  override render(): TemplateResult {
    const languageLabel = normalizeLanguageLabel(this.language);
    return html`
      <div class="block">
        <div class="toolbar">
          <span class="language-label">${languageLabel}</span>
          <div class="toolbar-actions">
            <button
              type="button"
              class="toolbar-button"
              aria-pressed=${this.viewState.showLineNumbers}
              @click=${() => this.handleToggleLineNumbers()}
            >
              行号
            </button>
            <button
              type="button"
              class="toolbar-button"
              aria-pressed=${this.viewState.wrapLines}
              @click=${() => this.handleToggleWrap()}
            >
              自动换行
            </button>
            <button
              type="button"
              class="toolbar-button"
              data-copy-state=${this.copyState}
              @click=${() => this.handleCopyClick()}
            >
              ${COPY_BUTTON_LABEL[this.copyState]}
            </button>
          </div>
        </div>
        ${this.renderCode()}
      </div>
    `;
  }
}

declare global {
  interface HTMLElementTagNameMap {
    "metre-code-block": MetreCodeBlock;
  }
}
