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
import { deepActiveElement } from "../../a11y/keyboard-guard.js";
import {
  APPROVAL_LEVELS,
  loadApprovalLevel,
  setApprovalLevel,
  availableRuntimeModes,
  type ApprovalLevelId,
  type ExecApprovalsGateway,
  type RuntimeModeDef,
  type RuntimeModeId,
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
  FLOATING_DEFAULT_MARGIN,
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
  options?: { externalOnly?: boolean; selectedRuntimeMode?: RuntimeModeId | null },
): PermChipDef[] {
  if (options?.externalOnly) {
    // 外部引擎不走内置 exec.approvals：不出放手程度 / 允许清单芯片，只出引擎档位芯片。
    if (!runtimePolicy) {
      return [];
    }
    const modes = availableRuntimeModes(runtimePolicy);
    const selected = options.selectedRuntimeMode ? modes.find((mode) => mode.id === options.selectedRuntimeMode) : undefined;
    const selectedName = selected?.name ?? modes[modes.length - 1]?.name ?? "";
    const label = "引擎：" + selectedName;
    return [{ id: "runtime-mode", label, estimatedWidth: estimateChipWidth(label) }];
  }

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

type OpenMenu = "level" | "allowlist" | "runtime-mode" | "overflow" | null;

@customElement("metre-perm-chips")
export class MetrePermChips extends LitElement {
  @property({ attribute: false }) gateway: ExecApprovalsGateway | null = null;
  @property({ type: Boolean }) disabled = false;
  /** 不传表示内置会话（走 perm-policy 的三档）；传了表示外部引擎，按 maxRuntimeMode 封顶。 */
  @property({ attribute: false }) runtimePolicy: RuntimePolicy | null = null;
  @property({ attribute: false }) layoutInputs: PermChipsLayoutInputs = DEFAULT_LAYOUT_INPUTS;
  /** 外部引擎会话：只出引擎档位芯片，不出内置 exec.approvals 的放手程度 / 允许清单芯片。 */
  @property({ type: Boolean }) externalOnly = false;
  /** 当前选中的引擎档位；为 null 或不在可选范围内时按最高可选档显示。 */
  @property({ type: String }) runtimeMode: RuntimeModeId | null = null;

  @state() private level: ApprovalLevelId | "custom" | null = null;
  @state() private allowlistView: AllowlistSnapshotView | null = null;
  @state() private allowlistInput = "";
  @state() private allowlistNote = "";
  @state() private openMenu: OpenMenu = null;
  @state() private busy = false;
  @state() private errorText = "";

  private menuOpener: HTMLButtonElement | null = null;
  private levelFocusGeneration = 0;

  static override styles = css`
    :host {
      display: flex;
      flex-wrap: var(--metre-perm-chip-wrap, nowrap);
      align-items: center;
      gap: 8px;
      position: relative;
      z-index: ${Z_INDEX_LAYERS.bar};
      font-family: var(--metre-sans);
    }
    .pk-perm-chip {
      white-space: var(--metre-perm-label-space, normal);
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
      /* The placement width and maximum height describe this outer box. */
      box-sizing: border-box;
      display: flex;
      flex-direction: column;
      gap: 6px;
      border: 1px solid var(--metre-line);
      background: var(--metre-card);
      color: var(--metre-text);
      border-radius: 12px;
      padding: 8px;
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
    .pk-perm-pop .pk-perm-pop__item {
      border: 1px solid var(--metre-line-strong, #ccc);
      background: var(--metre-surface, #fff);
      color: var(--metre-text, #111);
      border-radius: 6px;
      padding: 6px 10px;
      font: inherit;
      font-size: 13px;
      text-align: left;
      cursor: pointer;
    }
    .pk-perm-pop .pk-perm-pop__item:disabled {
      opacity: 0.5;
      cursor: default;
    }
    .pk-perm-pop .pk-perm-pop__item[aria-checked="true"] {
      border-color: var(--metre-accent, #3366ff);
      color: var(--metre-accent, #3366ff);
    }
    .pk-perm-allow__row {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      padding: 4px 0;
      border-bottom: 1px solid var(--metre-line, #eee);
      font-size: 12px;
    }
    .pk-perm-allow__pattern {
      flex: 1;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
      color: var(--metre-text, #111);
    }
    .pk-perm-pop .pk-perm-allow__remove {
      flex: 0 0 auto;
      border: 1px solid var(--metre-line-strong, #ccc);
      background: var(--metre-surface, #fff);
      color: var(--metre-text, #111);
      border-radius: 6px;
      padding: 2px 8px;
      font: inherit;
      font-size: 12px;
      cursor: pointer;
    }
    .pk-perm-pop .pk-perm-allow__remove:disabled {
      opacity: 0.5;
      cursor: default;
    }
    .pk-perm-pop .pk-perm-allow__input {
      box-sizing: border-box;
      width: 100%;
      border: 1px solid var(--metre-line-strong, #ccc);
      border-radius: 6px;
      background: var(--metre-bg, #fff);
      color: var(--metre-text, #111);
      padding: 6px 8px;
      font: inherit;
      font-size: 13px;
    }
    .pk-perm-pop .pk-perm-allow__add {
      border: 1px solid var(--metre-accent, #3366ff);
      background: var(--metre-surface, #fff);
      color: var(--metre-accent, #3366ff);
      border-radius: 6px;
      padding: 6px 10px;
      font: inherit;
      font-size: 13px;
      cursor: pointer;
      align-self: flex-end;
    }
    .pk-perm-pop .pk-perm-allow__add:disabled {
      opacity: 0.5;
      cursor: default;
    }
    .pk-perm-note {
      font-size: 12px;
      color: var(--metre-muted);
    }
  `;

  private readGeneration = 0;

  override connectedCallback(): void {
    super.connectedCallback();
    if (this.hasUpdated) {
      void this.refresh();
    }
  }

  override disconnectedCallback(): void {
    this.readGeneration++;
    super.disconnectedCallback();
  }

  protected override willUpdate(changed: PropertyValues<this>): void {
    if (changed.has("gateway")) {
      this.readGeneration++;
      this.level = null;
      this.allowlistView = null;
      this.allowlistInput = "";
      this.allowlistNote = "";
      this.errorText = "";
      this.busy = false;
      this.openMenu = null;
      this.menuOpener = null;
    }
  }

  override updated(changed: PropertyValues<this>): void {
    if (changed.has("gateway") || (changed.has("disabled") && !this.disabled && !this.busy)) {
      void this.refresh();
    }
  }

  private async refresh(): Promise<void> {
    const gateway = this.gateway;
    if (!gateway || !this.isConnected) {
      return;
    }
    const generation = ++this.readGeneration;
    const isCurrent = () => generation === this.readGeneration && gateway === this.gateway;
    this.busy = true;
    this.errorText = "";
    try {
      const level = await loadApprovalLevel(gateway);
      if (!isCurrent()) {
        return;
      }
      this.level = level;
      const view = level === "ask" ? await loadAllowlistView(gateway) : null;
      if (isCurrent()) {
        this.allowlistView = view;
      }
    } catch (error) {
      if (isCurrent()) {
        this.errorText = error instanceof Error ? error.message : String(error);
      }
    } finally {
      if (isCurrent()) {
        this.busy = false;
      }
    }
  }

  private async writePermission<T>(
    write: (gateway: ExecApprovalsGateway) => Promise<T>,
    shouldRefresh: (result: T) => boolean,
    closeLevelMenu = false,
  ): Promise<void> {
    const gateway = this.gateway;
    if (!gateway || !this.isConnected || this.busy || this.disabled) {
      return;
    }
    const generation = this.readGeneration;
    const isCurrent = () => generation === this.readGeneration && gateway === this.gateway;
    this.busy = true;
    let refreshNeeded = false;
    try {
      const result = await write(gateway);
      refreshNeeded = isCurrent() && shouldRefresh(result);
    } catch (error) {
      if (isCurrent()) {
        this.errorText = error instanceof Error ? error.message : String(error);
      }
    } finally {
      if (isCurrent()) {
        this.busy = false;
        if (closeLevelMenu) {
          this.openMenu = null;
        }
      }
    }
    if (refreshNeeded) {
      await this.refresh();
    }
  }

  private pickLevel(levelId: ApprovalLevelId): Promise<void> {
    return this.writePermission((gateway) => setApprovalLevel(gateway, levelId), () => true, true);
  }

  private addAllowlistPattern(confirmed: boolean): Promise<void> {
    return this.writePermission(
      (gateway) => addAllowlistEntry(gateway, this.allowlistInput, { confirmed }),
      (outcome) => {
        this.allowlistNote = outcome.note;
        if (outcome.added) {
          this.allowlistInput = "";
        }
        return outcome.added || !outcome.needsBareStarConfirm;
      },
    );
  }

  private removeAllowlistPattern(pattern: string): Promise<void> {
    return this.writePermission((gateway) => removeAllowlistEntry(gateway, { pattern }), () => true);
  }

  private toggleMenu(menu: OpenMenu, opener: HTMLButtonElement | null = null): void {
    this.openMenu = this.openMenu === menu ? null : menu;
    const generation = ++this.levelFocusGeneration;
    this.menuOpener = this.openMenu ? opener : null;
    if (!this.menuOpener || this.openMenu !== "level") {
      return;
    }
    const document = this.ownerDocument;
    const previous = deepActiveElement(document);
    void this.updateComplete.then(() => {
      if (generation !== this.levelFocusGeneration || !this.isConnected || this.openMenu !== "level") {
        return;
      }
      const current = deepActiveElement(document);
      if (current && current !== previous && current !== opener && current !== document.body) {
        return;
      }
      const checked = this.renderRoot.querySelector<HTMLButtonElement>(
        '[role="menuitemradio"][aria-checked="true"]:not(:disabled)',
      );
      const first = this.renderRoot.querySelector<HTMLButtonElement>(
        '[role="menuitemradio"]:not(:disabled)',
      );
      (checked ?? first)?.focus({ preventScroll: true });
    });
  }

  private readonly handleMenuEscape = (event: KeyboardEvent): void => {
    if (
      this.openMenu === null ||
      this.disabled ||
      event.key !== "Escape" ||
      event.defaultPrevented ||
      event.isComposing ||
      event.keyCode === 229
    ) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    const opener = this.menuOpener;
    this.toggleMenu(null);
    if (opener?.isConnected && !opener.disabled) {
      opener.focus({ preventScroll: true });
    }
  };

  private placementFor(contentWidth: number, contentHeight: number): FloatingAnchorPlacement {
    const rect = this.getBoundingClientRect();
    const anchor = makeRect(rect.left, rect.top, rect.width, rect.height);
    // Anchor the popover to this chip itself, using the real window size: layoutInputs.viewport
    // is only a test-injected default (a fixed 1024x700), never the live page, and with an empty
    // avoidRects the floating-anchor geometry has nothing nearby to hug, so it was opening at a
    // generic spot disconnected from the chip. Folding the chip's own rect into avoidRects makes
    // "hug the nearest avoidRects edge" hug the chip's own top/bottom edge instead.
    const viewport: Viewport = {
      width: this.ownerDocument.documentElement.clientWidth || window.innerWidth || this.layoutInputs.viewport.width,
      height: window.innerHeight || this.layoutInputs.viewport.height,
    };
    const avoidRects = [...this.layoutInputs.avoidRects, anchor];
    // Border-box width must fit between both viewport margins before horizontal placement.
    const width = Math.min(contentWidth, Math.max(0, viewport.width - 2 * FLOATING_DEFAULT_MARGIN));
    return computeFloatingAnchorPlacement({
      anchorRect: anchor,
      avoidRects,
      contentWidth: width,
      contentHeight,
      viewport,
    });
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
        @keydown=${this.handleMenuEscape}
        style=${`left:${placement.left}px;top:${placement.top}px;width:${placement.width}px;max-height:${placement.maxHeight}px;`}
      >
        ${APPROVAL_LEVELS.map(
          (level) => html`
            <button
              type="button"
              class="pk-perm-pop__item"
              role="menuitemradio"
              aria-checked=${String(this.level === level.id)}
              title=${level.hint}
              ?disabled=${this.busy || this.disabled}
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
        @keydown=${this.handleMenuEscape}
        style=${`left:${placement.left}px;top:${placement.top}px;width:${placement.width}px;max-height:${placement.maxHeight}px;`}
      >
        ${(this.allowlistView?.entries ?? []).map(
          (entry) => html`
            <div class="pk-perm-allow__row">
              <span class="pk-perm-allow__pattern">${entry.pattern}</span>
              <button type="button" class="pk-perm-allow__remove" aria-label=${"移除 " + entry.pattern} ?disabled=${this.busy || this.disabled} @click=${() => this.removeAllowlistPattern(entry.pattern)}>移除</button>
            </div>
          `,
        )}
        <input
          type="text"
          class="pk-perm-allow__input"
          aria-label="添加允许清单规则"
          .value=${this.allowlistInput}
          ?disabled=${this.busy || this.disabled}
          @input=${(event: Event) => (this.allowlistInput = (event.target as HTMLInputElement).value)}
        />
        <button type="button" class="pk-perm-allow__add" ?disabled=${this.busy || this.disabled} @click=${() => this.addAllowlistPattern(false)}>加进清单</button>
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
        @keydown=${this.handleMenuEscape}
        style=${`left:${placement.left}px;top:${placement.top}px;width:${placement.width}px;max-height:${placement.maxHeight}px;`}
      >
        ${layout.overflowChips.map(
          (chip) => html`
            <button
              type="button"
              class="pk-perm-pop__item"
              data-chip-id=${chip.id}
              @click=${() => {
                const opener = this.renderRoot.querySelector<HTMLButtonElement>(".pk-perm-overflow");
                this.toggleMenu(chip.id, opener);
                // The overflow choice disappears when its submenu opens.
                if (chip.id !== "level") {
                  opener?.focus({ preventScroll: true });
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

  private pickRuntimeMode(modeId: RuntimeModeId): void {
    // 只更新本地选中档位并通知外层；引擎档位不走内置 exec.approvals，绝不碰 gateway。
    this.runtimeMode = modeId;
    this.openMenu = null;
    this.dispatchEvent(new CustomEvent("metre-runtime-mode-change", { detail: { modeId }, bubbles: true, composed: true }));
  }

  private renderRuntimeModeMenu(): TemplateResult | typeof nothing {
    if (this.openMenu !== "runtime-mode" || !this.runtimePolicy) {
      return nothing;
    }
    const modes: readonly RuntimeModeDef[] = availableRuntimeModes(this.runtimePolicy);
    const selected = this.runtimeMode ? modes.find((mode) => mode.id === this.runtimeMode) : undefined;
    const activeId = selected?.id ?? modes[modes.length - 1]?.id ?? null;
    const placement = this.placementFor(200, 180);
    return html`
      <div
        class="pk-perm-pop pk-perm-menu"
        role="menu"
        aria-label="引擎档位"
        @keydown=${this.handleMenuEscape}
        style=${`left:${placement.left}px;top:${placement.top}px;width:${placement.width}px;max-height:${placement.maxHeight}px;`}
      >
        ${modes.map(
          (mode) => html`
            <button type="button" class="pk-perm-option" data-runtime-mode=${mode.id} aria-pressed=${String(activeId === mode.id)} @click=${() => this.pickRuntimeMode(mode.id)}>${mode.name}</button>
          `,
        )}
      </div>
    `;
  }

  override render(): TemplateResult {
    const level = this.level ?? "auto";
    const chipDefs = buildPermChipDefs(level, this.runtimePolicy, { externalOnly: this.externalOnly, selectedRuntimeMode: this.runtimeMode });
    const { containerWidth, sendButtonWidth, overflowButtonWidth, gap } = this.layoutInputs;
    const layout = resolvePermChipLayout(chipDefs, containerWidth, sendButtonWidth, overflowButtonWidth, gap);

    const menuForChip = (chipId: PermChipId): OpenMenu =>
      chipId === "level" ? "level" : chipId === "allowlist" ? "allowlist" : chipId === "runtime-mode" ? "runtime-mode" : null;

    return html`
      ${layout.visibleChips.map(
        (chip) => html`
          <button
            type="button"
            class="pk-perm-chip"
            data-chip-id=${chip.id}
            aria-expanded=${String(this.openMenu !== null && this.openMenu === menuForChip(chip.id))}
            ?disabled=${this.disabled || this.busy}
            @click=${(event: MouseEvent) =>
              this.toggleMenu(menuForChip(chip.id), event.currentTarget as HTMLButtonElement)}
            @keydown=${this.openMenu === chip.id ? this.handleMenuEscape : nothing}
          >
            ${chip.label}
          </button>
        `,
      )}
      ${layout.folded
        ? html`
            <button
              type="button"
              class="pk-perm-overflow"
              aria-label="更多"
              ?disabled=${this.disabled || this.busy}
              aria-expanded=${String(this.openMenu === "overflow")}
              @click=${(event: MouseEvent) => this.toggleMenu("overflow", event.currentTarget as HTMLButtonElement)}
              @keydown=${this.handleMenuEscape}
            >
              ⋯
            </button>
          `
        : nothing}
      ${this.disabled ? nothing : this.renderLevelMenu()}
      ${this.disabled ? nothing : this.renderAllowlistMenu()}
      ${this.disabled ? nothing : this.renderOverflowMenu(layout)}
      ${this.disabled ? nothing : this.renderRuntimeModeMenu()}
      ${this.errorText ? html`<p class="pk-perm-note" role="alert">${this.errorText}</p>` : nothing}
    `;
  }
}

declare global {
  interface HTMLElementTagNameMap {
    "metre-perm-chips": MetrePermChips;
  }
}
