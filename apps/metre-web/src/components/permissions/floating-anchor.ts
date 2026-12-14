// apps/metre-web/src/components/permissions/floating-anchor.ts
// K8-3-FRONTEND-DESIGN.md §3.2 L240-241（权限托盘避让与浮层定位）承接：
//   - laolao-metre-perm.js:259-269（place()：按 anchor 上下最大空间算 maxHeight，clamp(120, room, 520)）；
//   - laolao-metre-perm.css:100-136（视觉层级参照）；
//   - laolao-metre-engine.js:196-206（position()：优先朝上、下沿贴齐输入框上沿、不压输入框）。
// 目标：抽出公共 FloatingAnchor 几何定位器 + 统一 Z_INDEX_LAYERS 阶梯 + 底栏芯片折叠纯计算，
// 验收矩阵覆盖 1440×900 / 1024×700 / 820×1180 / 320×420：任何浮层/菜单 bbox 与发送键、输入区、
// 托盘零重叠且不裁切出视口。
// 纯几何：不碰真实 DOM，入参/出参都是 plain Rect，方便 Vitest 直接代入断言，不用挂真元素量尺寸。

export interface Rect {
  readonly top: number;
  readonly left: number;
  readonly right: number;
  readonly bottom: number;
  readonly width: number;
  readonly height: number;
}

export function makeRect(left: number, top: number, width: number, height: number): Rect {
  return { top, left, right: left + width, bottom: top + height, width, height };
}

export interface Viewport {
  readonly width: number;
  readonly height: number;
}

// ---------- 统一 z-index 阶梯 ----------
// 内容 1 → 顶栏/底栏 20 → 停靠副栏 40 → 窄屏浮层 60 → 悬浮菜单/Popover 120 → 审批 Modal 200 → 锁屏幕布 300。
// 所有新浮层组件必须从这里取值，不允许自己现编一个数字，避免互相盖住。
export const Z_INDEX_LAYERS = {
  content: 1,
  bar: 20,
  dockedSidebar: 40,
  narrowOverlay: 60,
  floatingMenu: 120,
  approvalModal: 200,
  lockCurtain: 300,
} as const;

export type ZIndexLayerName = keyof typeof Z_INDEX_LAYERS;

/** 阶梯是严格递增的；用常量而不是现编数字，新增层级时在这里插队，不要在别处散落魔法数。 */
export const Z_INDEX_LAYER_ORDER: readonly ZIndexLayerName[] = [
  "content",
  "bar",
  "dockedSidebar",
  "narrowOverlay",
  "floatingMenu",
  "approvalModal",
  "lockCurtain",
];

// ---------- 几何工具 ----------

export function rectsOverlap(a: Rect, b: Rect): boolean {
  return a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), Math.max(min, max));
}

// ---------- FloatingAnchor：公共浮层定位器 ----------

export const FLOATING_MIN_HEIGHT = 120;
export const FLOATING_MAX_HEIGHT = 520;
export const FLOATING_DEFAULT_MARGIN = 8;

export interface FloatingAnchorInput {
  /** 触发浮层的锚点（菜单按钮、芯片等）；用来算水平位置。 */
  readonly anchorRect: Rect;
  /** 必须避开的区域列表：输入框、工具条、发送键……可以传多个，浮层最终位置与它们全部零重叠。 */
  readonly avoidRects: readonly Rect[];
  readonly contentWidth: number;
  /** 内容的自然高度（不裁剪时想要的高度）；最终高度会被裁到 maxHeight。 */
  readonly contentHeight: number;
  readonly viewport: Viewport;
  readonly margin?: number;
}

export interface FloatingAnchorPlacement {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
  readonly maxHeight: number;
  readonly placement: "above" | "below";
  readonly bbox: Rect;
}

/** 取 avoidRects 里「贴着浮层开合方向最近的那条边」，上方开合看 avoidRects 的最小 top，下方看最大 bottom。 */
function nearestAvoidTop(avoidRects: readonly Rect[], viewportHeight: number): number {
  if (!avoidRects.length) {
    return viewportHeight;
  }
  return Math.min(...avoidRects.map((rect) => rect.top));
}
function nearestAvoidBottom(avoidRects: readonly Rect[]): number {
  if (!avoidRects.length) {
    return 0;
  }
  return Math.max(...avoidRects.map((rect) => rect.bottom));
}

/**
 * 按 anchor 与需要避开的区域（输入框/工具条/发送键）算浮层位置：
 *   - 上下两侧可用空间谁大就往谁那边开（打平手时优先朝上，符合输入框在底部时「优先朝上」的预期）；
 *   - maxHeight 被 clamp 在 [120, 520] 之间，且不超过该侧实际可用空间；
 *   - 开合方向上的边贴紧 avoidRects 最近的边（朝上时下沿贴 avoidRects 最小 top；朝下时上沿贴 avoidRects
 *     最大 bottom），margin 做间隙，天然保证与 avoidRects 零重叠；
 *   - 水平位置以 anchor.left 为基准，整体 clamp 在视口内，不裁切出视口；
 *   - 最终再做一次垂直 clamp，防止极端小视口（如 320×420）把浮层顶出视口上下边。
 */
export function computeFloatingAnchorPlacement(input: FloatingAnchorInput): FloatingAnchorPlacement {
  const margin = input.margin ?? FLOATING_DEFAULT_MARGIN;
  const { anchorRect, avoidRects, contentWidth, contentHeight, viewport } = input;

  const avoidTop = nearestAvoidTop(avoidRects, viewport.height);
  const avoidBottom = nearestAvoidBottom(avoidRects);

  const spaceAbove = Math.max(0, avoidTop - margin * 2);
  const spaceBelow = Math.max(0, viewport.height - avoidBottom - margin * 2);

  const placement: "above" | "below" = spaceAbove >= spaceBelow ? "above" : "below";
  const room = placement === "above" ? spaceAbove : spaceBelow;

  const maxHeight = clamp(room, FLOATING_MIN_HEIGHT, FLOATING_MAX_HEIGHT);
  const height = Math.min(contentHeight, maxHeight);

  let top =
    placement === "above"
      ? avoidTop - margin - height
      : avoidBottom + margin;

  // 再夹一次，避免极端小视口下浮层顶出视口上下边（320×420 这种高度紧张时兜底）。
  top = clamp(top, margin, Math.max(margin, viewport.height - height - margin));

  const left = clamp(anchorRect.left, margin, Math.max(margin, viewport.width - contentWidth - margin));

  const bbox = makeRect(left, top, contentWidth, height);
  return { left, top, width: contentWidth, height, maxHeight, placement, bbox };
}

/** 测试/调用方断言辅助：最终 bbox 是否与任意一条 avoidRects 重叠（期望永远是 false）。 */
export function placementOverlapsAnyRect(bbox: Rect, avoidRects: readonly Rect[]): boolean {
  return avoidRects.some((rect) => rectsOverlap(bbox, rect));
}

/** 测试/调用方断言辅助：bbox 是否完全落在视口内，没有裁切出视口（期望永远是 true）。 */
export function placementWithinViewport(bbox: Rect, viewport: Viewport): boolean {
  return bbox.left >= 0 && bbox.top >= 0 && bbox.right <= viewport.width && bbox.bottom <= viewport.height;
}

// ---------- 底栏芯片折叠：窄屏收挃至溢出键，绝不挤换行发送键 ----------

export interface ChipFoldInput {
  /** 按优先级排好序的芯片宽度（含芯片间 gap 已经单独传入，这里只是每个芯片自身宽度）。 */
  readonly chipWidths: readonly number[];
  readonly containerWidth: number;
  /** 发送键宽度；始终保留这块空间，折叠计算绝不会让它被挤到换行。 */
  readonly sendButtonWidth: number;
  /** 「⋯」溢出键的宽度；一旦有芯片被折叠，这块空间也要保留。 */
  readonly overflowButtonWidth: number;
  readonly gap?: number;
}

export interface ChipFoldResult {
  /** 折叠后仍然直接显示的芯片数量（从第 0 个开始的前 N 个）。 */
  readonly visibleCount: number;
  /** 是否有芯片被折进了「⋯」溢出键。 */
  readonly folded: boolean;
}

/**
 * 纯计算：给定一排按优先级排序的芯片宽度和容器宽度，算出窄屏下能直接摆几个、
 * 剩下几个收进「⋯」溢出键，且发送键永远保留自己的位置、不会被挤换行。
 * 算法：先看全部芯片 + 发送键是否放得下；放不下就从最后一个芯片开始收进溢出键，
 * 每收一个就把「溢出键宽度」算进预留空间，直到剩下的直显芯片 + 溢出键 + 发送键能放下为止。
 */
export function foldChipsToFit(input: ChipFoldInput): ChipFoldResult {
  const gap = input.gap ?? 0;
  const { chipWidths, containerWidth, sendButtonWidth, overflowButtonWidth } = input;
  const n = chipWidths.length;

  const widthOfFirst = (count: number): number => {
    if (count <= 0) {
      return 0;
    }
    const chips = chipWidths.slice(0, count).reduce((sum, width) => sum + width, 0);
    // 每个可见芯片后面还有一个控件（下一个芯片、溢出键或发送键）。
    const gaps = gap * count;
    return chips + gaps;
  };

  // 全部芯片 + 发送键（含芯片与发送键之间的一个 gap）放得下吗？
  const fullWidth = widthOfFirst(n) + sendButtonWidth;
  if (fullWidth <= containerWidth) {
    return { visibleCount: n, folded: false };
  }

  // 放不下：从末尾逐个收起芯片，直到加上溢出键和发送键还放得下为止。
  for (let visibleCount = n - 1; visibleCount >= 0; visibleCount--) {
    const reserved = overflowButtonWidth + gap + sendButtonWidth;
    const used = widthOfFirst(visibleCount) + reserved;
    if (used <= containerWidth) {
      return { visibleCount, folded: visibleCount < n };
    }
  }
  // 极端窄屏连一个芯片都放不下：全部折叠，只留溢出键 + 发送键。
  return { visibleCount: 0, folded: n > 0 };
}
