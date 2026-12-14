/**
 * 首页空态舞台壳（K8-3 §5.3 场景 mw-home-recap）：13×11 像素节拍器 M 标志、衬线
 * 引导语、黑猫状态条、底部音乐厅舞台背景 + 像素黑猫静息条。纯展示组件——当前
 * 猫状态与引导文案由上层传入；接到真实的 `thread.events`/运行态数据是后续 PR
 * 的事（为什么状态词表是本地抄一份而不是从 `ui/src/lib/metre-cat` 导入，见
 * `metre-home-stage-logic.ts` 的文件头注释）。
 *
 * [kx9] 1:1 视觉还原 Lane C 补充（对照真机基线图 `metre-board-{day,night}.png`）：
 * 原来的占位 8×8 CSS 格子 M 换成真正的 13×11 像素节拍器 M Logo（`<metre-concert-mark>`，
 * 来自新增的纯像素模块 `../stage/metre-concert-art.ts`，原样照抄
 * `laolao-metre-brand.js` 的 LOGO 网格，不是本文件画的）；底部 `.stage` 背景从纯
 * CSS 渐变升级为挂载同一模块的像素音乐厅剪影 + 像素黑猫（`<metre-concert-skyline>`
 * + `<metre-concert-cat>`），和 `metre-composer-bar.ts` 顶部的舞台特效用的是同一套
 * 资产，保持两处视觉一致。引导语默认文案改为衬线体「把一件事，按拍子做完。」
 * （仅作为 `model` 属性未传时的组件内默认值；`metre-app.ts` 实际喂给本组件的
 * `HOME_STAGE_DEFAULT_MODEL` 文案本身在那个禁区文件里，接线是后续的事，这里只
 * 保证组件自己的默认值是对的）。
 *
 * 视觉验收断言：舞台净高始终 >= `STAGE_MIN_HEIGHT_PX`；挂在这个组件上方的月度回顾横条
 * 对舞台的遮挡始终是 0px（遮挡断言在回顾横条一侧，这里只保证舞台自己的净高）。
 */
import { LitElement, css, html, type TemplateResult, nothing } from "lit";
import { customElement, property } from "lit/decorators.js";
import { catStatusLabel, STAGE_MIN_HEIGHT_PX, type HomeStageModel } from "./metre-home-stage-logic.ts";
import "../stage/metre-concert-art.ts";

export type { HomeStageModel } from "./metre-home-stage-logic.ts";

/** Default guide-line copy when the host does not supply a `model` at all. */
const DEFAULT_GUIDE_TEXT = "把一件事，按拍子做完。";

@customElement("metre-home-stage")
export class MetreHomeStage extends LitElement {
  @property({ attribute: false }) model: HomeStageModel = {
    catStatus: "idle",
    guideText: DEFAULT_GUIDE_TEXT,
  };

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
      width: 52px;
      height: 44px;
    }
    .guide {
      margin: 0;
      font-family: var(--metre-serif);
      font-size: 14px;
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
    .cat-rest {
      display: inline-flex;
      align-items: center;
      gap: 6px;
    }
    .cat-rest .pixel-cat {
      width: 24px;
      height: 22px;
    }
    .cat-rest .label {
      font-size: 11px;
      color: var(--metre-muted);
    }
    .stage {
      box-sizing: border-box;
      width: 100%;
      border-top: 1px solid var(--metre-line);
      border-radius: 8px 8px 0 0;
      background: linear-gradient(to top, var(--metre-sidebar) 0%, transparent 100%);
      position: relative;
      overflow: hidden;
      display: flex;
      align-items: flex-end;
      justify-content: center;
    }
    .stage-hall {
      width: min(60%, 320px);
      height: 60%;
    }
    .stage-cat {
      position: absolute;
      right: 18%;
      bottom: 0;
      width: 11%;
      max-width: 40px;
      height: 85%;
    }
    @media (prefers-contrast: more) {
      .status,
      .mark {
        outline: 1px solid var(--metre-text);
        outline-offset: 1px;
      }
    }
  `;

  override render(): TemplateResult {
    return html`
      <metre-concert-mark class="mark"></metre-concert-mark>
      ${this.model.guideText ? html`<p class="guide">${this.model.guideText}</p>` : nothing}
      <div class="status" role="status" aria-label="黑猫状态">
        <span class="dot"></span>
        <span>${catStatusLabel(this.model.catStatus)}</span>
      </div>
      <div class="cat-rest" aria-hidden="true">
        <metre-concert-cat class="pixel-cat"></metre-concert-cat>
        <span class="label">静息中</span>
      </div>
      <div class="stage" aria-hidden="true" style=${`min-height: ${STAGE_MIN_HEIGHT_PX}px`}>
        <metre-concert-skyline class="stage-hall"></metre-concert-skyline>
        <metre-concert-cat class="stage-cat"></metre-concert-cat>
      </div>
    `;
  }
}

declare global {
  interface HTMLElementTagNameMap {
    "metre-home-stage": MetreHomeStage;
  }
}
