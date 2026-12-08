// apps/metre-web/src/components/permissions/metre-perm-chips.ts
// K8-3-FRONTEND-DESIGN.md §3.2 L240-241（权限托盘按钮行 + §3.2 行 9：底栏容器用 ResizeObserver
// 自适应折叠非核心芯片进「⋯」溢出键，绝不挤换行发送键）承接 laolao-metre-perm.js 的「按钮行」部分。
// 组合 perm-policy.ts（放手程度 + RuntimePolicy 封顶）、allowlist-store.ts（允许清单）、
// floating-anchor.ts（FloatingAnchor 定位 + Z_INDEX_LAYERS + 芯片折叠）三个纯模块成一个 Lit 组件。
//
// 严格目录隔离：本文件及同目录下的三个纯模块是本轮唯一新增内容，不碰 metre-app.ts、其他 K8-3
// 组件目录或旧 Control UI ui/src/——挂载进 metre-app.ts 是后续 PR 的事。

import { html, css, LitElement, nothing, type PropertyValues, type TemplateResult } from "lit";
import { customElement, property, state } from "lit/decorators.js";
import {
  APPROVAL_LEVELS,
  loadApprovalLevel,
  setApprovalLevel,
  availableRuntimeModes,
  runtimeModeCapNote,
  type ApprovalLevelId,
  type ExecApprovalsGateway,
  type RuntimeModeDef,
  type RuntimePolicy,
} from "./perm-policy.js";
import {
  addAllowlistEntry,
  loadAllowlistView,
  removeAllowlistEntry,
  type AllowlistSnapshotView,
} from "./allowlist-store.js";
import {
  computeFloatingAnchorPlacement,
  foldChipsToFit,
  makeRect,
  Z_INDEX_LAYERS,
  type FloatingAnchorPlacement,
  type Rect,
  type Viewport,
} from "./floating-anchor.js";

// ---------- 纯函数：芯片定义与折叠布局（组件 render() 只是把这些结果画出来） ----------

export type PermChipId = "level" | "allowlist" | "runtime-mode";

export interface PermChipDef {
  readonly id: PermChipId;
  readonly label: string;
  /** 估算宽度（像素），用于折叠计算；真实渲染时以 DOM 量得的宽度覆盖，这里只保证纯函数可测。 */
  readonly estimatedWidth: number;
}

const CHAR_WIDTH_PX = 14;
const CHIP_PADDING_PX = 24;

function estimateChipWidth(label: string): number {
  return Math.round([...label].length * CHAR_WIDTH_PX + CHIP_PADDING_PX);
}

/**
 * 按优先级从高到低排好的芯片定义：放手程度芯片永远第一个（最重要，最后才会被折叠）；
 * 「问我」档位下才出现允许清单芯片；外部引擎（传了 runtimePolicy）额外出现放手程度上限芯片。
 */
export function buildPermChipDefs(
  level: ApprovalLevelId | "custom",
  runtimePolicy: RuntimePolicy | null,
): PermChipDef[] {
  const levelDef = APPROVAL_LEVELS.find((candidate) => candidate.id === level);
  const levelLabel = levelDef?.name ?? "自定义";
  const chips: PermChipDef[] = [{ id: "level", label: levelLabel, estimatedWidth: estimateChipWidth(levelLabel) }];

  if (level === "ask") {
    chips.push({ id: "allowlist", label: "允许清单", estimatedWidth: estimateChipWidth("允许清单") });
  }

  if (runtimePolicy) {
    const modes = availableRuntimeModes(runtimePolicy);
    const capLabel = modes[modes.length - 1]?.name ?? "";
    const label = "引擎：" + capLabel;
    chips.push({ id: "runtime-mode", label, estimatedWidth: estimateChipWidth(label) });
  }

  return chips;
}

export interface PermChipLayout {
  readonly chips: readonly PermChipDef[];
  readonly visibleChips: readonly PermChipDef[];
  readonly overflowChips: readonly PermChipDef[];
  readonly folded: boolean;
}

/** 把 buildPermChipDefs 的结果喂给 foldChipsToFit，拆成「直显」与「折进 ⋯」两组，供 render() 直接用。 */
export function resolvePermChipLayout(
  chips: readonly PermChipDef[],
  containerWidth: number,
  sendButtonWidth: number,
  overflowButtonWidth: number,
  gap: number,
): PermChipLayout {
  const { visibleCount, folded } = foldChipsToFit({
    chipWidths: chips.map((chip) => chip.estimatedWidth),
    containerWidth,
    sendButtonWidth,
    overflowButtonWidth,
    gap,
  });
  return {
    chips,
    visibleChips: chips.slice(0, visibleCount),
    overflowChips: chips.slice(visibleCount),
    folded,
  };
}

// ---------- Lit 组件 ----------

export interface PermChipsLayoutInputs {
  readonly containerWidth: number;
  readonly sendButtonWidth: number;
  readonly overflowButtonWidth: number;
  readonly gap: number;
  readonly viewport: Viewport;
  /** 必须避开的区域（输入区、发送键等），用来算弹出菜单位置。 */
  readonly avoidRects: readonly Rect[];
}

const DEFAULT_LAYOUT_INPUTS: PermChipsLayoutInputs = {
  containerWidth: 640,
  sendButtonWidth: 72,
  overflowButtonWidth: 40,
  gap: 8,
  viewport: { width: 1024, height: 700 },
  avoidRects: [],
};

type OpenMenu = "level" | "allowlist" | "overflow" | null;

@customElement("metre-perm-chips")
export class MetrePermChips extends LitElement {
  @property({ attribute: false }) gateway: ExecApprovalsGateway | null = null;
  /** 不传表示内置会话（走 perm-policy 的三档）；传了表示外部引擎，按 maxRuntimeMode 封顶。 */
  @property({ attribute: false }) runtimePolicy: RuntimePolicy | null = null;
  @property({ attribute: false }) layoutInputs: PermChipsLayoutInputs = DEFAULT_LAYOUT_INPUTS;

  @state() private level: ApprovalLevelId | "custom" | null = null;
  @state() private allowlistView: AllowlistSnapshotView | null = null;
  @state() private allowlistInput = "";
  @state() private allowlistNote = "";
  @state() private openMenu: OpenMenu = null;
  @state() private busy = false;
  @state() private errorText = "";

  static override styles = css`
    :host {
      display: flex;
      align-items: center;
      gap: 8px;
      position: relative;
      z-index: ${Z_INDEX_LAYERS.bar};
      font-family: var(--metre-sans);
    }
    .pk-perm-chip {
      border: 1px solid var(--metre-line);
      background: var(--metre-card);
      color: var(--metre-text);
      border-radius: 999px;
      padding: 2px 10px;
      font-size: 12px;
      cursor: pointer;
      transition:
        border-color var(--motion-fast, 160ms) ease,
        background-color var(--motion-fast, 160ms) ease,
        color var(--motion-fast, 160ms) ease;
    }
    .pk-perm-chip:hover:not(:disabled) {
      border-color: var(--metre-accent);
      background: var(--metre-sidebar-hover);
    }
    .pk-perm-chip[aria-expanded="true"] {
      background: var(--metre-accent-soft);
      border-color: var(--metre-accent);
      color: var(--metre-accent);
    }
    .pk-perm-chip:focus-visible {
      outline: 2px solid var(--metre-accent);
      outline-offset: 2px;
    }
    .pk-perm-overflow {
      border: 1px solid var(--metre-line);
      background: var(--metre-card);
      color: var(--metre-text);
      border-radius: 999px;
      padding: 2px 8px;
      font-size: 12px;
      cursor: pointer;
      transition:
        border-color var(--motion-fast, 160ms) ease,
        background-color var(--motion-fast, 160ms) ease,
        color var(--motion-fast, 160ms) ease;
    }
    .pk-perm-overflow:hover {
      border-color: var(--metre-accent);
      background: var(--metre-sidebar-hover);
    }
    .pk-perm-overflow[aria-expanded="true"] {
      background: var(--metre-accent-soft);
      border-color: var(--metre-accent);
      color: var(--metre-accent);
    }
    .pk-perm-overflow:focus-visible {
      outline: 2px solid var(--metre-accent);
      outline-offset: 2px;
    }
    .pk-perm-pop {
      position: fixed;
      border: 1px solid var(--metre-line);
      background: var(--metre-card);
      color: var(--metre-text);
      border-radius: 12px;
      box-shadow: 0 12px 32px rgba(27, 26, 24, 0.14);
      overflow: auto;
      z-index: ${Z_INDEX_LAYERS.floatingMenu};
      font-family: var(--metre-sans);
    }
    .pk-perm-pop button {
      border: 1px solid transparent;
      background: transparent;
      color: var(--metre-text);
      border-radius: 8px;
      padding: 6px 10px;
      font: inherit;
      font-size: 12px;
      cursor: pointer;
      transition:
        background-color var(--motion-fast, 160ms) ease,
        color var(--motion-fast, 160ms) ease;
    }
    .pk-perm-pop button:hover:not(:disabled) {
      background: var(--metre-accent-soft);
      color: var(--metre-accent);
    }
    .pk-perm-pop button[aria-checked="true"] {
      background: var(--metre-accent-soft);
      color: var(--metre-accent);
    }
    .pk-perm-pop button:focus-visible {
      outline: 2px solid var(--metre-accent);
      outline-offset: 2px;
    }
    .pk-perm-pop button:disabled {
      cursor: not-allowed;
      color: var(--metre-muted);
    }
    .pk-perm-pop input {
      box-sizing: border-box;
      border: 1px solid var(--metre-line);
      border-radius: 10px;
      background: var(--metre-card);
      color: var(--metre-text);
      padding: 4px 8px;
      font: inherit;
      font-size: 12px;
    }
    .pk-perm-note {
      font-size: 12px;
      color: var(--metre-muted);
    }
  `;

  override connectedCallback(): void {
    super.connectedCallback();
    void this.refresh();
  }

  override updated(changed: PropertyValues<this>): void {
    if (changed.has("gateway") && this.gateway) {
      void this.refresh();
    }
  }

  private async refresh(): Promise<void> {
    if (!this.gateway) {
      return;
    }
    this.busy = true;
    this.errorText = "";
    try {
      this.level = await loadApprovalLevel(this.gateway);
      this.allowlistView = this.level === "ask" ? await loadAllowlistView(this.gateway) : null;
    } catch (error) {
      this.errorText = error instanceof Error ? error.message : String(error);
    } finally {
      this.busy = false;
    }
  }

  private async pickLevel(levelId: ApprovalLevelId): Promise<void> {
    if (!this.gateway || this.busy) {
      return;
    }
    this.busy = true;
    try {
      await setApprovalLevel(this.gateway, levelId);
      await this.refresh();
    } catch (error) {
      this.errorText = error instanceof Error ? error.message : String(error);
    } finally {
      this.busy = false;
      this.openMenu = null;
    }
  }

  private async addAllowlistPattern(confirmed: boolean): Promise<void> {
    if (!this.gateway || this.busy) {
      return;
    }
    this.busy = true;
    try {
      const outcome = await addAllowlistEntry(this.gateway, this.allowlistInput, { confirmed });
      this.allowlistNote = outcome.note;
      if (outcome.added) {
        this.allowlistInput = "";
      }
      if (outcome.added || !outcome.needsBareStarConfirm) {
        await this.refresh();
      }
      // needsBareStarConfirm 为 true 时不刷新：保留当前清单视图，只更新 allowlistNote 提示二次确认。
    } catch (error) {
      this.errorText = error instanceof Error ? error.message : String(error);
    } finally {
      this.busy = false;
    }
  }

  private async removeAllowlistPattern(pattern: string): Promise<void> {
    if (!this.gateway || this.busy) {
      return;
    }
    this.busy = true;
    try {
      await removeAllowlistEntry(this.gateway, { pattern });
      await this.refresh();
    } catch (error) {
      this.errorText = error instanceof Error ? error.message : String(error);
    } finally {
      this.busy = false;
    }
  }

  private toggleMenu(menu: OpenMenu): void {
    this.openMenu = this.openMenu === menu ? null : menu;
  }

  private placementFor(contentWidth: number, contentHeight: number): FloatingAnchorPlacement {
    const { viewport, avoidRects } = this.layoutInputs;
    // 锚点本身的精确坐标由宿主在挂载进 metre-app.ts 时通过 avoidRects/layoutInputs 提供真实尺寸；
    // 这里组件自身只保证算法正确，不在纯测试环境里依赖真实 getBoundingClientRect。
    const anchor = makeRect(0, 0, 1, 1);
    return computeFloatingAnchorPlacement({ anchorRect: anchor, avoidRects, contentWidth, contentHeight, viewport });
  }

  private renderLevelMenu(): TemplateResult | typeof nothing {
    if (this.openMenu !== "level") {
      return nothing;
    }
    const placement = this.placementFor(220, APPROVAL_LEVELS.length * 36 + 16);
    return html`
      <div
        class="pk-perm-pop"
        role="menu"
        aria-label="放手程度"
        style=${`left:${placement.left}px;top:${placement.top}px;width:${placement.width}px;max-height:${placement.maxHeight}px;`}
      >
        ${APPROVAL_LEVELS.map(
          (level) => html`
            <button
              type="button"
              role="menuitemradio"
              aria-checked=${String(this.level === level.id)}
              title=${level.hint}
              ?disabled=${this.busy}
              @click=${() => this.pickLevel(level.id)}
            >
              ${level.name}
            </button>
          `,
        )}
      </div>
    `;
  }

  private renderAllowlistMenu(): TemplateResult | typeof nothing {
    if (this.openMenu !== "allowlist") {
      return nothing;
    }
    const entryCount = this.allowlistView?.entries.length ?? 0;
    const placement = this.placementFor(260, Math.max(160, entryCount * 32 + 96));
    return html`
      <div
        class="pk-perm-pop"
        role="dialog"
        aria-label="允许清单"
        style=${`left:${placement.left}px;top:${placement.top}px;width:${placement.width}px;max-height:${placement.maxHeight}px;`}
      >
        <p class="pk-perm-note">${this.allowlistView?.note ?? ""}</p>
        ${(this.allowlistView?.entries ?? []).map(
          (entry) => html`
            <div class="pk-perm-allow__row">
              <span>${entry.pattern}</span>
              <button type="button" ?disabled=${this.busy} @click=${() => this.removeAllowlistPattern(entry.pattern)}>移除</button>
            </div>
          `,
        )}
        <input
          type="text"
          .value=${this.allowlistInput}
          ?disabled=${this.busy}
          @input=${(event: Event) => (this.allowlistInput = (event.target as HTMLInputElement).value)}
        />
        <button type="button" ?disabled=${this.busy} @click=${() => this.addAllowlistPattern(false)}>加进清单</button>
        ${this.allowlistNote ? html`<p class="pk-perm-note">${this.allowlistNote}</p>` : nothing}
      </div>
    `;
  }

  private renderOverflowMenu(layout: PermChipLayout): TemplateResult | typeof nothing {
    if (this.openMenu !== "overflow") {
      return nothing;
    }
    const placement = this.placementFor(200, layout.overflowChips.length * 36 + 16);
    return html`
      <div
        class="pk-perm-pop"
        role="menu"
        aria-label="更多"
        style=${`left:${placement.left}px;top:${placement.top}px;width:${placement.width}px;max-height:${placement.maxHeight}px;`}
      >
        ${layout.overflowChips.map(
          (chip) => html`
            <button
              type="button"
              data-chip-id=${chip.id}
              @click=${() => {
                this.openMenu = null;
                if (chip.id === "level") {
                  this.toggleMenu("level");
                }
                if (chip.id === "allowlist") {
                  this.toggleMenu("allowlist");
                }
              }}
            >
              ${chip.label}
            </button>
          `,
        )}
      </div>
    `;
  }

  private renderRuntimeModeNote(): TemplateResult | typeof nothing {
    if (!this.runtimePolicy) {
      return nothing;
    }
    const modes: readonly RuntimeModeDef[] = availableRuntimeModes(this.runtimePolicy);
    return html`<p class="pk-perm-note">${runtimeModeCapNote(this.runtimePolicy)}（可选：${modes.map((mode) => mode.name).join(" / ")}）</p>`;
  }

  override render(): TemplateResult {
    const level = this.level ?? "auto";
    const chipDefs = buildPermChipDefs(level, this.runtimePolicy);
    const { containerWidth, sendButtonWidth, overflowButtonWidth, gap } = this.layoutInputs;
    const layout = resolvePermChipLayout(chipDefs, containerWidth, sendButtonWidth, overflowButtonWidth, gap);

    const menuForChip = (chipId: PermChipId): OpenMenu => (chipId === "level" ? "level" : chipId === "allowlist" ? "allowlist" : null);

    return html`
      ${layout.visibleChips.map(
        (chip) => html`
          <button
            type="button"
            class="pk-perm-chip"
            data-chip-id=${chip.id}
            aria-expanded=${String(this.openMenu !== null && this.openMenu === menuForChip(chip.id))}
            @click=${() => this.toggleMenu(menuForChip(chip.id))}
          >
            ${chip.label}
          </button>
        `,
      )}
      ${layout.folded
        ? html`
            <button type="button" class="pk-perm-overflow" aria-label="更多" aria-expanded=${String(this.openMenu === "overflow")} @click=${() => this.toggleMenu("overflow")}>
              ⋯
            </button>
          `
        : nothing}
      ${this.renderLevelMenu()}
      ${this.renderAllowlistMenu()}
      ${this.renderOverflowMenu(layout)}
      ${this.renderRuntimeModeNote()}
      ${this.errorText ? html`<p class="pk-perm-note" role="alert">${this.errorText}</p>` : nothing}
    `;
  }
}

declare global {
  interface HTMLElementTagNameMap {
    "metre-perm-chips": MetrePermChips;
  }
}
