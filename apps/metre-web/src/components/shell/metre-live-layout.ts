// 响应式三栈外壳（K8-3-FRONTEND-DESIGN.md §3.2 L240-241 / §3.3 L248 / §5.2）：
// 把 styles/layout-shell.css 已落地的 z-index 阶梯、停靠/浮层断点与音乐厅舞台最小
// 高度契约，包成一个独立可复用的插槽式 Lit 外壳 <metre-live-layout>。
//
// 1:1 还原真实 Metre 桌面布局：停靠模式（>= 920px）是三根贯穿视口全高的列，
// .stack-sidebar / .stack-center / .stack-workbench 并排占满 .row-body；顶栏与
// 输入栏只属于中间列（.stack-center: .row-topbar → .stack-stage → .row-composer），
// 不再横跨侧栏或工作台。侧栏从顶部图标一路画到底部 METRE 胶囊/设置齿轮，工作台
// 从总谱标题一路画到底部滚动卡片，均以 1px 发丝线与中间列分隔。
//
// 六个插槽保持不变：topbar/sidebar/stage/workbench/composer/overlay；响应式属性
// sidebarOpen/workbenchOpen/splitMode 与导出 LIVE_LAYOUT_BREAKPOINT_PX 不变。
// 纯展示组件：是否显示侧栏/工作台、走停靠还是浮层完全由调用者通过属性控制，
// 这里不读窗口宽度、不碰网关、不持有会话状态——和 metre-recap-bar.ts /
// metre-home-stage.ts 同样的 model-vs-view 分层。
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
      background: var(--metre-bg);
      color: var(--metre-text);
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
      position: relative;
      overflow: hidden;
    }
    /* .row-body 是贯穿视口全高的 flex row：三列（sidebar / center / workbench）
       都是它的同级子节点，顶栏和输入栏不再横跨侧栏或工作台。 */
    .row-body {
      flex: 1 1 auto;
      min-height: 0;
      display: flex;
      position: relative;
      overflow: hidden;
    }
    /* 中间列自上而下只放顶栏、对话舞台、输入栏；min-height: 0 让舞台在窄屏
       收缩，但 stage 自身保留 --metre-stage-min-h 的音乐厅净高。 */
    .stack-center {
      flex: 1 1 auto;
      min-width: 0;
      display: flex;
      flex-direction: column;
      min-height: 0;
      background: var(--metre-bg);
    }
    .row-topbar {
      flex: none;
      height: var(--topbar-h, 48px);
      position: relative;
      z-index: var(--metre-z-bar, 20);
    }
    .stack-sidebar,
    .stack-workbench {
      flex: none;
      min-height: 0;
      overflow: auto;
      /* WebKit 在 min-height: 100vh 的不定高父级里不会让插槽内容自动拉伸到
         列底，显式 flex 列让整页侧栏/工作台填满三栈的视口全高。 */
      display: flex;
      flex-direction: column;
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
      position: relative;
      z-index: 10;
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
       390px / 520px 的最小宽度。断点字面量须与 LIVE_LAYOUT_BREAKPOINT_PX
       （= pane-split-store.ts 的 SPLIT_BREAKPOINT）保持一致。 */
    @media (min-width: 920px) {
      .shell[data-split-mode="dock"] .stack-sidebar {
        position: relative;
        flex: 0 0 auto;
        width: min(var(--metre-sidebar-width, 240px), 24vw);
        min-width: 210px;
        max-width: 300px;
        border-right: 1px solid var(--metre-line);
        background: var(--metre-sidebar);
      }
      .shell[data-split-mode="dock"] .stack-center {
        min-width: min(var(--metre-chat-min, 520px), 37vw);
      }
      .shell[data-split-mode="dock"] .stack-workbench {
        position: relative;
        flex: 0 1 var(--metre-panel-min, 390px);
        min-width: min(var(--metre-panel-min, 390px), 37vw);
        max-width: var(--metre-panel-max, 900px);
        border-left: 1px solid var(--metre-line);
        background: var(--metre-bg);
      }
    }

    /* 820×1180 一类端屏：侧栏/工作台退化为浮层，顶部永远让出 --topbar-h，
       绝不盖住 #834 汉堡键。断点字面量同上须与 920 保持一致。
       两个浮层各贴一边、各自限宽并铺不透明底：侧栏贴左、工作台贴右
       （此前两者都 left/right: 0 铺满整宽且透明，同开时工作台压在侧栏上、
       对话列整列被盖没）。
       同开时工作台优先、侧栏让位收起：窄屏放不下「侧栏 + 对话 + 工作台」
       三列（820 宽时对话只剩约 220px，一行几个字）。侧栏只是视觉上收起，
       sidebar-open 属性不动，工作台一关侧栏自动回来。 */
    @media (max-width: 919px) {
      .shell[data-split-mode="overlay"] .stack-sidebar,
      .shell[data-split-mode="overlay"] .stack-workbench {
        position: absolute;
        top: var(--topbar-h, 0px);
        bottom: 0;
        z-index: var(--metre-z-narrow-overlay, 60);
      }
      .shell[data-split-mode="overlay"] .stack-sidebar {
        left: 0;
        right: auto;
        width: min(var(--metre-sidebar-width, 240px), 85vw);
        border-right: 1px solid var(--metre-line);
        background: var(--metre-sidebar);
      }
      .shell[data-split-mode="overlay"] .stack-workbench {
        left: auto;
        right: 0;
        /* 与 metre-app.ts 窄屏 .scenario-workbench 浮层宽度同一契约。 */
        width: min(360px, 85vw);
        border-left: 1px solid var(--metre-line);
        background: var(--metre-bg);
      }
      :host([sidebar-open][workbench-open]) .shell[data-split-mode="overlay"] .stack-sidebar {
        display: none;
      }
    }

    /* 平板宽（600px~919px）：浮层只盖住中间列一侧，舞台与输入栏按已打开的浮层
       宽度让出内边距，对话内容在可见带里重排，而不是仍按整行宽度排版、一端被
       浮层裁掉（输入栏占位文字、模型名、送出键都藏在浮层底下）。
       工作台宽度再封顶到 100% - 360px，对话列永远 >= 360px（600px 时工作台
       让到 240px）；侧栏被工作台顶掉时（见上）也不再让左内边距。
       顶栏不让：它在浮层之上（浮层 top 让出 --topbar-h），汉堡键保持原位。
       600px 以下浮层可达 85vw，属手机抽屉语义，照旧整块覆盖、不重排。 */
    @media (min-width: 600px) and (max-width: 919px) {
      .shell[data-split-mode="overlay"] .stack-workbench {
        width: min(360px, calc(100% - 360px));
      }
      :host([sidebar-open]:not([workbench-open])) .shell[data-split-mode="overlay"] .stack-stage,
      :host([sidebar-open]:not([workbench-open])) .shell[data-split-mode="overlay"] .row-composer {
        padding-left: min(var(--metre-sidebar-width, 240px), 85vw);
      }
      :host([workbench-open]) .shell[data-split-mode="overlay"] .stack-stage,
      :host([workbench-open]) .shell[data-split-mode="overlay"] .row-composer {
        padding-right: min(360px, calc(100% - 360px));
      }
    }
  `;

  override render(): TemplateResult {
    return html`
      <div class="shell" data-split-mode=${this.splitMode}>
        <div class="row-body">
          <div class="stack-sidebar" ?hidden=${!this.sidebarOpen}>
            <slot name="sidebar"></slot>
          </div>
          <div class="stack-center">
            <div class="row-topbar"><slot name="topbar"></slot></div>
            <div class="stack-stage"><slot name="stage"></slot></div>
            <div class="row-composer"><slot name="composer"></slot></div>
          </div>
          <div class="stack-workbench" ?hidden=${!this.workbenchOpen}>
            <slot name="workbench"></slot>
          </div>
        </div>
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
