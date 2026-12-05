/**
 * 首页空态舞台壳（K8-3 §5.3 场景 mw-home-recap）：像素 M 标志、引导语、黑猫状态条、
 * 底部音乐厅舞台背景。纯展示组件——当前猫状态与引导文案由上层传入；接到真实的
 * `thread.events`/运行态数据是后续 PR 的事（为什么状态词表是本地抄一份而不是从
 * `ui/src/lib/metre-cat` 导入，见 `metre-home-stage-logic.ts` 的文件头注释）。
 *
 * 视觉验收断言：舞台净高始终 >= `STAGE_MIN_HEIGHT_PX`；挂在这个组件上方的月度回顾横条
 * 对舞台的遮挡始终是 0px（遮挡断言在回顾横条一侧，这里只保证舞台自己的净高）。
 */
import { LitElement, css, html, type TemplateResult } from "lit";
import { customElement, property } from "lit/decorators.js";
import { catStatusLabel, STAGE_MIN_HEIGHT_PX, type HomeStageModel } from "./metre-home-stage-logic.ts";

export type { HomeStageModel } from "./metre-home-stage-logic.ts";

// 8x8 像素画的 "M"：每行一个 8 位 0/1 字符串，按行拼起来再拆成布尔数组。
const PIXEL_M_ROWS: readonly string[] = [
  "10000001",
  "11000011",
  "10100101",
  "10011001",
  "10000001",
  "10000001",
  "10000001",
  "10000001",
];
const PIXEL_M: readonly boolean[] = PIXEL_M_ROWS.join("")
  .split("")
  .map((bit) => bit === "1");

@customElement("metre-home-stage")
export class MetreHomeStage extends LitElement {
  @property({ attribute: false }) model: HomeStageModel = { catStatus: "idle", guideText: "" };

  static override styles = css`
    :host {
      display: flex;
      flex-direction: column;
      align-items: center;
      gap: 16px;
      width: 100%;
      box-sizing: border-box;
    }
    .mark {
      width: 48px;
      height: 48px;
      display: grid;
      grid-template-columns: repeat(8, 1fr);
      grid-template-rows: repeat(8, 1fr);
      gap: 1px;
    }
    .mark i {
      background: transparent;
      border-radius: 1px;
    }
    .mark i.on {
      background: var(--metre-accent);
    }
    .guide {
      margin: 0;
      font-size: 13.5px;
      line-height: 1.6;
      color: var(--metre-muted);
      text-align: center;
      max-width: 42ch;
    }
    .status {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      box-sizing: border-box;
      padding: 2px 10px;
      border: 1px solid var(--metre-line);
      border-radius: 999px;
      font-size: 12px;
      color: var(--metre-muted);
      background: var(--metre-surface);
    }
    .status .dot {
      width: 6px;
      height: 6px;
      border-radius: 50%;
      background: var(--metre-v1);
    }
    .stage {
      box-sizing: border-box;
      width: 100%;
      border-top: 1px solid var(--metre-line);
      border-radius: 8px 8px 0 0;
      background: linear-gradient(to top, var(--metre-sidebar) 0%, transparent 100%);
    }
    @media (prefers-contrast: more) {
      .status,
      .mark i.on {
        outline: 1px solid var(--metre-text);
        outline-offset: 1px;
      }
    }
  `;

  override render(): TemplateResult {
    return html`
      <div class="mark" role="img" aria-label="Metre 像素标志">
        ${PIXEL_M.map((on) => html`<i class=${on ? "on" : ""}></i>`)}
      </div>
      <p class="guide">${this.model.guideText}</p>
      <div class="status" role="status">
        <span class="dot"></span>
        <span>${catStatusLabel(this.model.catStatus)}</span>
      </div>
      <div class="stage" aria-hidden="true" style=${`min-height: ${STAGE_MIN_HEIGHT_PX}px`}></div>
    `;
  }
}

declare global {
  interface HTMLElementTagNameMap {
    "metre-home-stage": MetreHomeStage;
  }
}
