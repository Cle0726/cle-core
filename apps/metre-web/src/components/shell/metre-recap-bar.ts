/**
 * 月度回顾顶条（K8-3 §5.3 场景 mw-home-recap）：迁移自旧注入
 * `laolao-recap.css`/`laolao-recap.js` 在 Metre 模式下的单行横条形态——折叠时固定
 * 52px 高、不遮挡舞台；展开时正文变成 `position: absolute` 的浮层，不挤占布局高度
 * （对舞台的遮挡始终 0px）。
 *
 * 纯展示组件：回顾文案与月份由上层算好后通过 `model` 传入，这里不发网关请求、不读
 * localStorage，也不判断「这个月是否该出现」的时间窗口——那些和会话/学习数据的取数
 * 逻辑一起留给接数据的后续 PR。可测的纯逻辑在 `metre-recap-bar-logic.ts`。
 */
import { LitElement, css, html, nothing, type TemplateResult } from "lit";
import { customElement, property, state } from "lit/decorators.js";
import { hasMultipleLines, monthLabel, type RecapBarModel } from "./metre-recap-bar-logic.ts";

export type { RecapBarModel } from "./metre-recap-bar-logic.ts";

/** Fired when the user dismisses the bar for the current month. */
export const RECAP_BAR_CLOSE_EVENT = "metre-recap-close";

@customElement("metre-recap-bar")
export class MetreRecapBar extends LitElement {
  @property({ attribute: false }) model: RecapBarModel = { month: "", lines: [], short: false };

  @state() private expanded = false;

  static override styles = css`
    :host {
      display: block;
      height: var(--metre-recap-h, 52px);
      box-sizing: border-box;
      position: relative;
      z-index: 6;
    }
    .bar {
      display: flex;
      align-items: center;
      gap: 10px;
      height: 100%;
      box-sizing: border-box;
      padding: 6px 10px 6px 12px;
      border: 1px solid var(--metre-line, var(--metre-line-strong));
      border-radius: 8px;
      background: var(--metre-card);
      color: var(--metre-text);
      font-family: var(--metre-sans);
      box-shadow: 0 1px 2px rgba(27, 26, 24, 0.04);
      transition: border-color var(--motion-fast, 180ms) ease;
    }
    .bar:hover {
      border-color: var(--metre-line-strong);
    }
    .title {
      flex: none;
      white-space: nowrap;
      font-size: 12px;
      letter-spacing: 0.02em;
      color: var(--metre-muted);
    }
    .title.has-dot::after {
      content: "·";
      margin-left: 10px;
      color: var(--metre-muted);
      opacity: 0.65;
    }
    .body {
      flex: 1 1 auto;
      min-width: 0;
    }
    .line {
      margin: 0;
      font-size: 12.5px;
      line-height: 1.4;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
      color: var(--metre-text);
    }
    .line:not(:first-child) {
      display: none;
    }
    .body.expanded {
      position: absolute;
      top: calc(100% + 6px);
      left: -1px;
      right: -1px;
      z-index: 12;
      box-sizing: border-box;
      padding: 11px 14px 12px;
      border: 1px solid var(--metre-line);
      border-radius: 12px;
      background: var(--metre-card);
      box-shadow: 0 12px 32px rgba(27, 26, 24, 0.14);
    }
    .body.expanded .line {
      margin: 4px 0 0;
      font-size: 13px;
      line-height: 1.6;
      white-space: normal;
      overflow: visible;
      display: block;
    }
    .body.expanded .line:first-child {
      margin-top: 0;
    }
    .actions {
      flex: none;
      margin-left: auto;
      display: inline-flex;
      align-items: center;
      gap: 6px;
    }
    button {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      flex: none;
      min-height: 24px;
      padding: 0 10px;
      border: 1px solid var(--metre-line);
      border-radius: 999px;
      background: var(--metre-card);
      color: var(--metre-text);
      font: inherit;
      font-size: 12px;
      cursor: pointer;
      transition:
        color var(--motion-fast, 150ms) ease,
        border-color var(--motion-fast, 150ms) ease,
        background-color var(--motion-fast, 150ms) ease;
    }
    button:hover {
      color: var(--metre-accent);
      border-color: var(--metre-accent);
      background: var(--metre-accent-soft);
    }
    button:focus-visible {
      outline: 2px solid var(--metre-accent);
      outline-offset: 2px;
    }
    button[aria-expanded="true"] {
      color: var(--metre-accent);
      border-color: var(--metre-accent);
      background: var(--metre-accent-soft);
    }
    .close {
      border-color: var(--metre-line);
      color: var(--metre-text);
    }
    .close:hover {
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
  `;

  override connectedCallback(): void {
    super.connectedCallback();
    this.addEventListener("keydown", this.onKeydown);
  }

  override disconnectedCallback(): void {
    this.removeEventListener("keydown", this.onKeydown);
    super.disconnectedCallback();
  }

  override render(): TemplateResult {
    const multi = hasMultipleLines(this.model);
    const label = monthLabel(this.model.month);
    return html`
      <div class="bar">
        <span class="title ${!this.expanded && multi ? "has-dot" : ""}">${label}回顾</span>
        <div class="body ${this.expanded ? "expanded" : ""}">
          ${this.model.lines.map((line) => html`<p class="line">${line}</p>`)}
        </div>
        <div class="actions">
          ${multi
            ? html`
                <button
                  type="button"
                  aria-expanded=${this.expanded}
                  aria-label=${`${this.expanded ? "收拢" : "展开"}${label}回顾全文`}
                  @click=${this.toggle}
                >
                  ${this.expanded ? "收拢" : "展开"}
                </button>
              `
            : nothing}
          ${multi && !this.expanded
            ? nothing
            : html`
                <button
                  type="button"
                  class="close"
                  aria-label=${`关闭${label}回顾，这个月不再出现`}
                  @click=${this.close}
                >
                  关闭
                </button>
              `}
        </div>
      </div>
    `;
  }

  private readonly onKeydown = (event: KeyboardEvent): void => {
    if (event.key === "Escape" && this.expanded) {
      // Move focus before the expanded-only close button leaves the DOM.
      if (this.shadowRoot?.activeElement?.matches("button.close")) {
        this.shadowRoot.querySelector<HTMLButtonElement>("button[aria-expanded]")?.focus({ preventScroll: true });
      }
      this.toggle();
    }
  };

  private readonly toggle = (): void => {
    this.expanded = !this.expanded;
  };

  private readonly close = (): void => {
    this.dispatchEvent(new CustomEvent(RECAP_BAR_CLOSE_EVENT, { bubbles: true, composed: true }));
  };
}

declare global {
  interface HTMLElementTagNameMap {
    "metre-recap-bar": MetreRecapBar;
  }
}
