// 响应式三栈外壳（K8-3-FRONTEND-DESIGN.md §3.2 L240-241 / §3.3 L248 / §5.2）：
// 把 styles/layout-shell.css 已落地的 z-index 阶梯、停靠/浮层断点与音乐厅舞台最小
// 高度契约，包成一个独立可复用的插槽式 Lit 外壳 <metre-live-layout>。
//
// 三栈：左侧侧栏（sidebar）/ 中间舞台（stage）/ 右侧工作台（workbench），外加永远
// 固定首行的顶栏（topbar）、永远固定末行的输入栏（composer），以及审批/锁定/命令
// 面板共用的顶层遮罩（overlay）。纯展示组件：是否显示侧栏/工作台、走停靠还是浮层
// 完全由调用者通过属性控制，这里不读窗口宽度、不碰网关、不持有会话状态——和
// metre-recap-bar.ts / metre-home-stage.ts 同样的 model-vs-view 分层。
//
// 严格文件边界：本文件与其单测是这次改动的全部范围，不碰
// metre-app.ts / main.ts / layout-shell.css / tokens.css；只读引用
// panes/pane-split-store.ts 的断点常量，确保数值不与之drift，不修改该文件。
//
// 零 !important（app-hygiene-ratchet.test.ts 红线 1 覆盖）、零 any、零品牌词、零
// ui/src/ 依赖。CSS 媒体查询断点无法直接用 CSS 变量表达，这里把字面量写成
// SPLIT_BREAKPOINT 的值并在单测里断言两者相等，防止未来其中一处改了另一处没同步。

import { LitElement, css, html, type TemplateResult } from "lit";
import { customElement, property } from "lit/decorators.js";
import { SPLIT_BREAKPOINT, type SplitMode } from "../panes/pane-split-store.ts";

export type { SplitMode } from "../panes/pane-split-store.ts";

/**
 * The dock/overlay breakpoint (px) used by this shell's media queries, kept
 * numerically equal to `pane-split-store.ts`'s `SPLIT_BREAKPOINT`. CSS media
 * query features cannot reference a custom property, so the stylesheet below
 * hardcodes the matching literal; this export lets a test assert the two
 * never drift apart.
 */
export const LIVE_LAYOUT_BREAKPOINT_PX = SPLIT_BREAKPOINT;

@customElement("metre-live-layout")
export class MetreLiveLayout extends LitElement {
  /** Whether the left sidebar stack is shown (docked or as a drawer). */
  @property({ type: Boolean, attribute: "sidebar-open", reflect: true }) sidebarOpen = false;

  /** Whether the right workbench stack is shown (docked or as a drawer). */
  @property({ type: Boolean, attribute: "workbench-open", reflect: true }) workbenchOpen = false;

  /**
   * "dock" (room >= LIVE_LAYOUT_BREAKPOINT_PX): sidebar/workbench sit inline
   * beside the stage, each clamped to the shared panel width contract.
   * "overlay" (narrower room): sidebar/workbench become floating drawers
   * that start below the topbar, never covering it (guards #834's hamburger
   * button). The caller computes which mode applies (e.g. via
   * `computeSplitLayout` from `pane-split-store.ts`) and passes it down --
   * this component does not read window size itself.
   */
  @property({ attribute: "split-mode", reflect: true }) splitMode: SplitMode = "dock";

  static override styles = css`
    :host {
      display: flex;
      flex-direction: column;
      position: relative;
      box-sizing: border-box;
      height: 100%;
      min-height: 0;
      font-family: var(--metre-sans);
    }
    /* .shell 由宿主 flex 列拉伸，不再用百分比 height：WebKit 在 <metre-app> 这类
       只有 min-height: 100vh、高度不确定的 flex 父级里，会把子元素百分比 height
       解析成 auto，导致输入栏浮在屏幕中间、侧栏只画到一半。 */
    .shell {
      display: flex;
      flex-direction: column;
      flex: 1 1 auto;
      min-height: 0;
    }
    /* 顶栏永远是第一行、固定高度（flex: none），绝不会被 .row-body 里的内容
       撑爆或挤到底部。 */
    .row-topbar {
      flex: none;
      position: relative;
      z-index: var(--metre-z-bar, 20);
    }
    .row-body {
      flex: 1 1 auto;
      min-height: 0;
      display: flex;
      position: relative;
      overflow: hidden;
    }
    .stack-sidebar,
    .stack-workbench {
      flex: none;
      min-height: 0;
      overflow: auto;
    }
    .stack-sidebar[hidden],
    .stack-workbench[hidden] {
      display: none;
    }
    .stack-stage {
      flex: 1 1 auto;
      min-width: 0;
      min-height: var(--metre-stage-min-h, 180px);
      overflow: auto;
    }
    .row-composer {
      flex: none;
    }
    /* 审批/锁定/命令面板共用的顶层遮罩：覆盖整壳，.layer-overlay 自身为 pointer-events: none，
       空层不拦截点击；::slotted(*) 给插槽里挂载的遮罩内容恢复 pointer-events: auto（继承进其 shadow root）。 */
    .layer-overlay {
      position: absolute;
      inset: 0;
      z-index: var(--metre-z-approval-modal, 200);
      pointer-events: none;
    }
    .layer-overlay ::slotted(*) {
      pointer-events: auto;
    }

    /* 1440×900 一类宽屏：停靠模式，复用 layout-shell.css 的
       --metre-panel-min / --metre-chat-min / --metre-panel-max 变量契约。
       侧栏单独按 --metre-sidebar-width 收缩；工作台与舞台的 min-width 用
       37vw 封顶，保证 920px~1024px 三栈同开时仍有空间，不会被 row-body
       的 overflow: hidden 裁掉；1440px+ 时 37vw 大于令牌值，仍保留
       400px / 520px 的最小宽度。断点字面量须与 LIVE_LAYOUT_BREAKPOINT_PX
       （= pane-split-store.ts 的 SPLIT_BREAKPOINT）保持一致。 */
    @media (min-width: 920px) {
      .shell[data-split-mode="dock"] .stack-sidebar {
        position: relative;
        flex: 0 0 auto;
        width: min(var(--metre-sidebar-width, 260px), 24vw);
        min-width: 220px;
        max-width: 320px;
      }
      .shell[data-split-mode="dock"] .stack-workbench {
        position: relative;
        flex: 0 1 var(--metre-panel-min, 400px);
        min-width: min(var(--metre-panel-min, 400px), 37vw);
        max-width: var(--metre-panel-max, 900px);
      }
      .shell[data-split-mode="dock"] .stack-stage {
        min-width: min(var(--metre-chat-min, 520px), 37vw);
      }
    }

    /* 820×1180 一类端屏：侧栏/工作台退化为浮层，顶部永远让出 --topbar-h，
       绝不盖住 #834 汉堡键。断点字面量同上须与 920 保持一致。 */
    @media (max-width: 919px) {
      .shell[data-split-mode="overlay"] .stack-sidebar,
      .shell[data-split-mode="overlay"] .stack-workbench {
        position: absolute;
        top: var(--topbar-h, 0px);
        left: 0;
        right: 0;
        bottom: 0;
        z-index: var(--metre-z-narrow-overlay, 60);
      }
    }
  `;

  override render(): TemplateResult {
    return html`
      <div class="shell" data-split-mode=${this.splitMode}>
        <div class="row-topbar"><slot name="topbar"></slot></div>
        <div class="row-body">
          <div class="stack-sidebar" ?hidden=${!this.sidebarOpen}>
            <slot name="sidebar"></slot>
          </div>
          <div class="stack-stage">
            <slot name="stage"></slot>
          </div>
          <div class="stack-workbench" ?hidden=${!this.workbenchOpen}>
            <slot name="workbench"></slot>
          </div>
        </div>
        <div class="row-composer"><slot name="composer"></slot></div>
        <div class="layer-overlay"><slot name="overlay"></slot></div>
      </div>
    `;
  }
}

declare global {
  interface HTMLElementTagNameMap {
    "metre-live-layout": MetreLiveLayout;
  }
}
