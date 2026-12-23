/**
 * 侧边栏自动隐藏控制器：复用原生的展开/收起按钮和菜单；收起后不保留图标栏。
 * 本模块只导出纯函数/类和一个工厂函数；没有模块加载期副作用，调用方显式调一次
 * createSidebarAutohideController().reconcile() 才会接管 DOM。
 */

export interface SplitPaneAttributes {
  workspaceSplit: string | null;
  workspaceDock: string | null;
  browserWorkspace: string | null;
}

export function isSplitPane(attrs: SplitPaneAttributes): boolean {
  return (
    attrs.workspaceSplit === "1" || attrs.workspaceDock === "1" || attrs.browserWorkspace === "1"
  );
}

export interface DesktopLayoutInput {
  innerWidth: number;
  isSplitPane: boolean;
  hasChatShell: boolean;
}

// 拆分面板在任何宽度下都用原生汉堡按钮加浮层菜单；宽的那一半即便超过 850px
// 也不能单独起一套单窗口悬停控制器，否则会把真正的菜单变成摆设。
export function isDesktopLayout(input: DesktopLayoutInput): boolean {
  return input.innerWidth > 1100 && !input.isSplitPane && input.hasChatShell;
}

export interface PaintAttributesInput {
  active: boolean;
  peek: boolean;
  cardActive: boolean;
  collapsed: boolean;
}

export interface PaintAttributes {
  peek: "1" | null;
  auto: "1" | null;
  card: "1" | null;
  inert: boolean;
  toggleLabel: string;
}

export function computePaintAttributes(input: PaintAttributesInput): PaintAttributes {
  const { active, peek, cardActive, collapsed } = input;
  return {
    peek: active && peek ? "1" : null,
    auto: active ? "1" : null,
    card: active && (peek || cardActive) ? "1" : null,
    inert: Boolean(active && !peek),
    toggleLabel: active && peek ? "固定侧边栏" : collapsed ? "展开侧边栏" : "折叠侧边栏",
  };
}

export interface MovementEvent {
  type: string;
  isTrusted: boolean;
  movementX: number;
  movementY: number;
  clientX: number;
  clientY: number;
  now: number;
}

export interface MovementState {
  movedAt: number;
  moveX: number;
  moveY: number;
}

export interface MovementResult {
  moved: boolean;
  state: MovementState;
}

// 只认真的移动：停在把手上时若最近确实移动过才算，经过而非停留不算。
export function trackMovement(event: MovementEvent, state: MovementState): MovementResult {
  if (!event.isTrusted) {
    return { moved: false, state };
  }
  const moved =
    event.type === "pointerenter"
      ? event.now - state.movedAt < 120
      : Boolean(
          event.movementX ||
          event.movementY ||
          event.clientX !== state.moveX ||
          event.clientY !== state.moveY,
        );
  if (event.type !== "pointerenter" && moved) {
    return {
      moved: true,
      state: { movedAt: event.now, moveX: event.clientX, moveY: event.clientY },
    };
  }
  return { moved, state };
}

export function computeEdgeNear(nearX: number): number {
  return Math.max(0, Math.min(1, 1 - (nearX - 10) / 110));
}

export function computeShiftDelta(before: number, after: number): number | null {
  const dx = before - after;
  if (Math.abs(dx) < 2) {
    return null;
  }
  return dx;
}

export interface MenuRect {
  width: number;
  height: number;
  visibilityHidden: boolean;
  isInert: boolean;
}

export function isMenuOpen(rects: MenuRect[]): boolean {
  return rects.some(
    (rect) => rect.width > 0 && rect.height > 0 && !rect.visibilityHidden && !rect.isInert,
  );
}

export interface TimerScheduler {
  setTimeout: (handler: () => void, timeout: number) => ReturnType<typeof setTimeout>;
  clearTimeout: (handle: ReturnType<typeof setTimeout>) => void;
}

/** 单槛位定时器：再次 schedule() 会先取消上一个待执行的调用。 */
export class TimerBag {
  private readonly scheduler: TimerScheduler;
  private handle: ReturnType<typeof setTimeout> | null = null;

  constructor(scheduler: TimerScheduler) {
    this.scheduler = scheduler;
  }

  get active(): boolean {
    return this.handle !== null;
  }

  schedule(fn: () => void, delay: number): void {
    this.clear();
    this.handle = this.scheduler.setTimeout(() => {
      this.handle = null;
      fn();
    }, delay);
  }

  clear(): void {
    if (this.handle !== null) {
      this.scheduler.clearTimeout(this.handle);
      this.handle = null;
    }
  }
}

// 延迟到调用时才读取 setTimeout/clearTimeout：直接 `{ setTimeout, clearTimeout }` 会在模块加载时
// 把函数引用绑死，若测试随后调用 vi.useFakeTimers() 替换全局定时器，这里已经捕获的真实函数
// 不会跟着切换，导致 vi.advanceTimersByTime() 对经它调度的回调完全不起作用。
const defaultScheduler: TimerScheduler = {
  setTimeout: (handler, timeout) => setTimeout(handler, timeout),
  clearTimeout: (handle) => clearTimeout(handle),
};

export interface SidebarAutohideWindow {
  innerWidth: number;
  addEventListener: typeof window.addEventListener;
  removeEventListener: typeof window.removeEventListener;
  requestAnimationFrame: (callback: () => void) => number;
  getComputedStyle: typeof window.getComputedStyle;
  matchMedia?: (query: string) => { matches: boolean };
}

export interface SidebarAutohideOptions {
  doc: Document;
  win: SidebarAutohideWindow;
}

export interface SidebarAutohideController {
  reconcile: () => void;
  destroy: () => void;
}

interface TooltipHost extends Element {
  content?: string;
}

interface AppShellHost extends Element {
  requestUpdate?: () => void;
  navDrawerOpen?: boolean;
  navDrawerTrigger?: Element | null;
  closeNavDrawer?: (options: { restoreFocus: boolean }) => void;
}

const TOGGLE_SELECTOR =
  '[data-pinkie-sidebar-toggle], button[aria-label="收起侧边栏"], button[aria-label="折叠侧边栏"], button[aria-label="展开侧边栏"]';
const CLICK_TOGGLE_SELECTOR =
  '[data-pinkie-sidebar-toggle], .sidebar button[aria-label="收起侧边栏"], .sidebar button[aria-label="折叠侧边栏"], .sidebar button[aria-label="展开侧边栏"]';
const SIDEBAR_DATA_TOGGLE_SELECTOR = ".sidebar [data-pinkie-sidebar-toggle]";
const FLOATING_MENUS_SELECTOR = ".laolao-mode-menu, .laolao-footer-overflow, .laolao-menu";
const GLIDE_ROWS_SELECTOR =
  ".sidebar-recent-session, .sidebar .nav-item, .sidebar .laolao-classic-more";
// 第二列省略时与第一列相同：量的是正文列，动的是外面的滚动框（避免把整段长对话重新合成）。
const SHIFT_TARGETS: Array<[string, string]> = [
  [".shell--chat .chat-thread-inner", ".shell--chat .chat-thread"],
  [".shell--chat .agent-chat__composer-shell", ".shell--chat .agent-chat__composer-shell"],
  [".shell--chat .chat-queue", ".shell--chat .chat-queue"],
];

type ShiftSnapshot = Array<[string, string, number]>;

export function createSidebarAutohideController(
  options: SidebarAutohideOptions,
): SidebarAutohideController {
  const { doc, win } = options;
  const root = doc.documentElement;

  let auto: boolean | null = null;
  let peek = false;
  let internal = false;
  let keyboard = false;
  let cardUntil = 0;
  let sidebar: HTMLElement | null = null;
  let edge: HTMLButtonElement | null = null;
  let pendingEdgeFocus: HTMLElement | null = null;
  let heldEnterTarget: HTMLButtonElement | null = null;
  let destroyed = false;
  let sidebarAbort: AbortController | null = null;

  let movementState: MovementState = { movedAt: -1e9, moveX: -1, moveY: -1 };
  let nearX = 999;
  let nearFrame = 0;
  let glide: HTMLSpanElement | null = null;
  let glideRow: Element | null = null;

  const closeTimer = new TimerBag(defaultScheduler);
  const revealTimer = new TimerBag(defaultScheduler);
  const cardTimer = new TimerBag(defaultScheduler);
  const collapseTimer = new TimerBag(defaultScheduler);

  const reducedMotion = (): boolean =>
    win.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;

  const splitPaneNow = (): boolean =>
    isSplitPane({
      workspaceSplit: root.getAttribute("data-laolao-workspace-split"),
      workspaceDock: root.getAttribute("data-laolao-workspace-dock"),
      browserWorkspace: root.getAttribute("data-laolao-browser-workspace"),
    });

  const desktopNow = (): boolean =>
    isDesktopLayout({
      innerWidth: win.innerWidth,
      isSplitPane: splitPaneNow(),
      hasChatShell: doc.querySelector(".shell--chat") !== null,
    });

  const collapsedNow = (): boolean => sidebar?.classList.contains("sidebar--collapsed") ?? false;

  const toggleButton = (): HTMLButtonElement | null =>
    sidebar?.querySelector<HTMLButtonElement>(TOGGLE_SELECTOR) ?? null;

  const nativeToggleClick = (): void => {
    const button = toggleButton();
    if (!button || !sidebar?.isConnected || !desktopNow()) {
      return;
    }
    internal = true;
    try {
      button.click();
    } finally {
      internal = false;
    }
  };

  const setAttr = (node: Element, name: string, value: string | null): void => {
    if (value == null) {
      if (node.hasAttribute(name)) {
        node.removeAttribute(name);
      }
      return;
    }
    if (node.getAttribute(name) !== value) {
      node.setAttribute(name, value);
    }
  };

  const paint = (): void => {
    if (destroyed) {
      return;
    }
    const active = Boolean(sidebar?.isConnected) && desktopNow() && Boolean(auto);
    const attrs = computePaintAttributes({
      active,
      peek,
      cardActive: performance.now() < cardUntil,
      collapsed: collapsedNow(),
    });
    setAttr(root, "data-pinkie-sidebar-peek", attrs.peek);
    setAttr(root, "data-pinkie-sidebar-auto", attrs.auto);
    setAttr(root, "data-pinkie-sidebar-card", attrs.card);
    if (edge) {
      setAttr(edge, "aria-expanded", String(Boolean(attrs.peek && sidebar?.isConnected)));
    }
    if (!attrs.peek) {
      pendingEdgeFocus = null;
      // Escape 归还焦点后，未松开的同一次 Enter 也不能重新展开。
      heldEnterTarget = attrs.auto && heldEnterTarget ? edge : null;
    }
    if (sidebar && sidebar.inert !== attrs.inert) {
      sidebar.inert = attrs.inert;
    }
    const button = toggleButton();
    if (button) {
      setAttr(button, "data-pinkie-sidebar-toggle", "1");
      setAttr(button, "aria-label", attrs.toggleLabel);
      // 外面的 openclaw-tooltip 负责弹提示，只更新它的文字；再写 title 会多出一个系统提示。
      const tip = button.closest("openclaw-tooltip") as TooltipHost | null;
      if (tip) {
        if (tip.content !== attrs.toggleLabel) {
          tip.content = attrs.toggleLabel;
        }
        setAttr(button, "title", null);
        if (button.dataset.pinkieTooltip) {
          delete button.dataset.pinkieTooltip;
        }
      } else if (button.dataset.pinkieTooltip) {
        if (button.dataset.pinkieTooltip !== attrs.toggleLabel) {
          button.dataset.pinkieTooltip = attrs.toggleLabel;
        }
      } else if (button.title !== attrs.toggleLabel) {
        button.title = attrs.toggleLabel;
      }
    }
  };

  const realMove = (event: PointerEvent): boolean => {
    const result = trackMovement(
      {
        type: event.type,
        isTrusted: event.isTrusted,
        movementX: event.movementX,
        movementY: event.movementY,
        clientX: event.clientX,
        clientY: event.clientY,
        now: performance.now(),
      },
      movementState,
    );
    movementState = result.state;
    return result.moved;
  };

  const reveal = (): void => {
    if (!sidebar?.isConnected || !desktopNow() || !auto || peek) {
      return;
    }
    closeTimer.clear();
    collapseTimer.clear();
    peek = true;
    if (sidebar) {
      sidebar.inert = false;
    }
    paint();
    if (collapsedNow()) {
      nativeToggleClick();
    }
    win.requestAnimationFrame(paint);
  };

  const revealIfStill = (): void => {
    if (edge?.matches(":hover")) {
      reveal();
    }
  };

  // 把手按下 Enter 后，浏览器会把同一次长按的重复键发给新焦点。
  // 仅取消原按键在把手和接焦开关上的重复激活；松开重按仍可固定侧栏。
  const onEdgeEnter = (event: KeyboardEvent): void => {
    if (event.key !== "Enter") {
      return;
    }
    if (event.type === "keyup") {
      heldEnterTarget = null;
      return;
    }
    if (event.isComposing || event.keyCode === 229) {
      return;
    }
    if (!event.repeat) {
      heldEnterTarget = event.target === edge && doc.activeElement === edge ? edge : null;
    } else if (
      heldEnterTarget &&
      event.target === heldEnterTarget &&
      doc.activeElement === heldEnterTarget
    ) {
      event.preventDefault();
    }
  };

  const onEdgeBlur = (event: FocusEvent): void => {
    if (event.target === heldEnterTarget) {
      heldEnterTarget = null;
    }
  };

  const onEdgeClick = (event: MouseEvent): void => {
    const panel = sidebar;
    const fromKeyboard = event.detail === 0 && doc.activeElement === edge;
    reveal();
    if (!fromKeyboard || !panel || !peek) {
      return;
    }
    // 把手在文档末尾。等原生开关重绘后再接焦，不抢用户已移开的焦点。
    pendingEdgeFocus = panel;
    win.requestAnimationFrame(() => {
      if (pendingEdgeFocus !== panel) {
        return;
      }
      pendingEdgeFocus = null;
      if (
        panel === sidebar &&
        panel.isConnected &&
        desktopNow() &&
        !collapsedNow() &&
        doc.activeElement === edge
      ) {
        const toggle = toggleButton();
        if (heldEnterTarget === edge) {
          heldEnterTarget = toggle;
        }
        toggle?.focus({ preventScroll: true });
      }
    });
  };

  const menuOpenNow = (): boolean =>
    isMenuOpen(
      Array.from(doc.querySelectorAll<HTMLElement>(FLOATING_MENUS_SELECTOR)).map((node) => {
        const rect = node.getBoundingClientRect();
        return {
          width: rect.width,
          height: rect.height,
          visibilityHidden: win.getComputedStyle(node).visibility === "hidden",
          isInert: node.closest("[inert]") !== null,
        };
      }),
    );

  // A desktop hover/collapse animation owns only its current desktop nav.
  // Never let its delayed native click operate on a narrow drawer or replacement.
  const clearDesktopTransition = (): void => {
    closeTimer.clear();
    revealTimer.clear();
    cardTimer.clear();
    collapseTimer.clear();
    pendingEdgeFocus = null;
    heldEnterTarget = null;
    peek = false;
    cardUntil = 0;
  };

  const conceal = (): void => {
    closeTimer.clear();
    if (!peek) {
      return;
    }
    peek = false;
    cardUntil = performance.now() + 220;
    paint();
    cardTimer.schedule(paint, 240);
    collapseTimer.schedule(() => {
      if (sidebar?.isConnected && desktopNow() && !peek && auto && !collapsedNow()) {
        nativeToggleClick();
      }
      paint();
    }, 230);
  };

  // 菜单挂在 body 上，离开侧栏去选菜单时继续保持展开；菜单关闭后再收回。
  const checkConceal = (): void => {
    if (destroyed) {
      return;
    }
    const focused = doc.activeElement;
    const typable =
      focused !== null && (keyboard || focused.matches('input,textarea,[contenteditable="true"]'));
    if (sidebar?.matches(":hover") || (sidebar?.contains(focused) && typable)) {
      return;
    }
    if (menuOpenNow()) {
      closeTimer.schedule(checkConceal, 180);
      return;
    }
    conceal();
  };

  const laterConceal = (): void => {
    closeTimer.schedule(checkConceal, 220);
  };

  const shiftFrom = (): ShiftSnapshot => {
    const snapshot: ShiftSnapshot = [];
    for (const [measure, move] of SHIFT_TARGETS) {
      const node = doc.querySelector<HTMLElement>(measure);
      if (node) {
        snapshot.push([measure, move, node.getBoundingClientRect().left]);
      }
    }
    return snapshot;
  };

  const shiftTo = (before: ShiftSnapshot): void => {
    if (destroyed || reducedMotion()) {
      return;
    }
    for (const [measure, move, left] of before) {
      const node = doc.querySelector<HTMLElement>(measure);
      const target = doc.querySelector<HTMLElement>(move);
      if (!node || !target) {
        continue;
      }
      const dx = computeShiftDelta(left, node.getBoundingClientRect().left);
      if (dx === null) {
        continue;
      }
      if (typeof target.animate === "function") {
        target.animate(
          [{ transform: `translateX(${dx.toFixed(1)}px)` }, { transform: "translateX(0)" }],
          { duration: 180, easing: "cubic-bezier(.22, 1, .36, 1)" },
        );
      }
    }
  };

  // 悬停柔光：一块会滑到鼠标所在那一行的浅色底，代替每行各自闪一下。
  const glideTo = (row: Element | null): void => {
    const shell = sidebar?.querySelector<HTMLElement>(".sidebar-shell");
    if (!shell) {
      return;
    }
    if (!glide || glide.parentElement !== shell) {
      glide?.remove();
      glide = doc.createElement("span");
      glide.className = "sb-glide";
      shell.prepend(glide);
      root.setAttribute("data-sb-glide", "");
    }
    if (!row) {
      glide.classList.remove("is-on");
      glideRow = null;
      return;
    }
    const base = shell.getBoundingClientRect();
    const rect = row.getBoundingClientRect();
    const jump = !glide.classList.contains("is-on");
    glide.classList.toggle("is-jump", jump);
    glide.style.transform = `translate(${rect.left - base.left}px, ${rect.top - base.top}px)`;
    glide.style.width = `${rect.width}px`;
    glide.style.height = `${rect.height}px`;
    if (jump) {
      void glide.offsetWidth;
      glide.classList.remove("is-jump");
    }
    glide.classList.add("is-on");
    glideRow = row;
  };

  const onDocumentClick = (event: Event): void => {
    const target = event.target;
    if (!(target instanceof Element)) {
      return;
    }
    const drawerToggle = target.closest(".topbar-nav-toggle");
    const sidebarToggle = target.closest(SIDEBAR_DATA_TOGGLE_SELECTOR);
    // 原生抽屉通常在 1100px 以上切换为固定侧栏；宽的拆分面板仍需要同一套浮层菜单，
    // 保留它原生的状态/渲染，让 Escape、外部点击和导航能正常关闭它。
    if (
      drawerToggle &&
      sidebar?.isConnected &&
      desktopNow() &&
      auto &&
      /^(?:chat|project|thinking|learning|unrestricted)$/.test(
        root.getAttribute("data-laolao-mode") ?? "",
      )
    ) {
      event.preventDefault();
      event.stopImmediatePropagation();
      closeTimer.clear();
      collapseTimer.clear();
      const before = shiftFrom();
      auto = false;
      peek = false;
      cardUntil = 0;
      paint();
      if (collapsedNow()) {
        nativeToggleClick();
      }
      win.requestAnimationFrame(() => {
        paint();
        shiftTo(before);
      });
      return;
    }
    if (splitPaneNow() && (sidebarToggle || (drawerToggle && win.innerWidth > 1100))) {
      const host = doc.querySelector("openclaw-app-shell") as AppShellHost | null;
      if (typeof host?.requestUpdate === "function") {
        event.preventDefault();
        event.stopImmediatePropagation();
        if (host.navDrawerOpen) {
          host.closeNavDrawer?.({ restoreFocus: true });
        } else {
          host.navDrawerTrigger = drawerToggle ?? sidebarToggle;
          host.navDrawerOpen = true;
          host.requestUpdate();
        }
        return;
      }
    }
    const button = target.closest(CLICK_TOGGLE_SELECTOR);
    if (
      !button ||
      internal ||
      !sidebar?.isConnected ||
      !sidebar.contains(button) ||
      !desktopNow()
    ) {
      return;
    }
    closeTimer.clear();
    collapseTimer.clear();
    const before = shiftFrom();
    if (auto && peek) {
      event.preventDefault();
      event.stopImmediatePropagation();
      auto = false;
      peek = false;
      cardUntil = 0;
      paint();
      shiftTo(before);
      return;
    }
    if (!auto && !collapsedNow()) {
      // 固定 → 收起：先带着完整内容滑出去，滑完再让原生侧栏收起（原生一收起就会重画成另一个样子）
      event.preventDefault();
      event.stopImmediatePropagation();
      auto = true;
      peek = false;
      cardUntil = 0;
      paint();
      shiftTo(before);
      collapseTimer.schedule(() => {
        if (sidebar?.isConnected && desktopNow() && auto && !peek && !collapsedNow()) {
          nativeToggleClick();
        }
        paint();
      }, 200);
      return;
    }
    auto = !collapsedNow();
    peek = false;
    cardUntil = 0;
    win.requestAnimationFrame(() => {
      paint();
      shiftTo(before);
    });
  };

  // 捕获时避开已打开的菜单，冒泡时再确认按键没被目标控件消费。
  const escapes = new WeakSet<KeyboardEvent>();
  const onKeydown = (event: KeyboardEvent): void => {
    keyboard = true;
    if (
      event.key === "Escape" &&
      peek &&
      !event.isComposing &&
      event.keyCode !== 229 &&
      !menuOpenNow()
    ) {
      escapes.add(event);
    }
  };

  const onEscape = (event: KeyboardEvent): void => {
    if (!escapes.delete(event) || event.defaultPrevented || !peek || menuOpenNow()) {
      return;
    }
    const focused = doc.activeElement;
    const inside = sidebar?.contains(focused);
    conceal();
    if (inside && (doc.activeElement === focused || doc.activeElement === doc.body)) {
      edge?.focus({ preventScroll: true });
    }
  };

  const onPointerdown = (event: PointerEvent): void => {
    keyboard = false;
    pendingEdgeFocus = null;
    heldEnterTarget = null;
    const target = event.target;
    const insideSidebar = target instanceof Node && (sidebar?.contains(target) ?? false);
    const insideFloatingMenu =
      target instanceof Element && target.closest(FLOATING_MENUS_SELECTOR) !== null;
    if (peek && !insideSidebar && target !== edge && !insideFloatingMenu) {
      conceal();
    }
  };

  const onResize = (): void => {
    if (!desktopNow()) {
      clearDesktopTransition();
    }
    paint();
  };

  const onDocumentPointermove = (event: PointerEvent): void => {
    const moved = Boolean(
      event.isTrusted &&
      (event.movementX ||
        event.movementY ||
        event.clientX !== movementState.moveX ||
        event.clientY !== movementState.moveY),
    );
    if (moved) {
      movementState = { movedAt: performance.now(), moveX: event.clientX, moveY: event.clientY };
    }
    if (!edge || !auto || peek) {
      return;
    }
    nearX = event.clientX;
    if (nearFrame) {
      return;
    }
    nearFrame = win.requestAnimationFrame(() => {
      nearFrame = 0;
      const near = computeEdgeNear(nearX);
      edge?.style.setProperty("--edge-near", near.toFixed(3));
    });
  };

  const onDocumentPointerover = (event: PointerEvent): void => {
    const target = event.target;
    if (!(target instanceof Node) || !(sidebar?.contains(target) ?? false)) {
      return;
    }
    const row = target instanceof Element ? target.closest(GLIDE_ROWS_SELECTOR) : null;
    if (row !== glideRow) {
      glideTo(row && !row.classList.contains("sidebar-recent-session--active") ? row : null);
    }
  };

  const onDocumentPointerout = (event: PointerEvent): void => {
    const target = event.target;
    const related = event.relatedTarget;
    const leavingSidebar = target instanceof Node && (sidebar?.contains(target) ?? false);
    const enteringSidebar = related instanceof Node && (sidebar?.contains(related) ?? false);
    if (leavingSidebar && !enteringSidebar) {
      glideTo(null);
    }
  };

  const onDocumentScroll = (event: Event): void => {
    const target = event.target;
    if (glideRow && target instanceof Node && target.contains(glideRow)) {
      glideTo(null);
    }
  };

  const reconcile = (): void => {
    if (destroyed) {
      return;
    }
    const current = doc.querySelector<HTMLElement>(".shell--chat .sidebar");
    const changed = sidebar !== current;
    if (changed) {
      clearDesktopTransition();
      if (sidebar) {
        sidebar.inert = false;
      }
      sidebarAbort?.abort();
      sidebarAbort = null;
      glide?.remove();
      glide = null;
      glideRow = null;
      root.removeAttribute("data-sb-glide");
      sidebar = current;
    }
    if (!current) {
      paint();
      return;
    }
    if (!desktopNow()) {
      clearDesktopTransition();
    }
    if (changed) {
      sidebarAbort = new AbortController();
      const { signal } = sidebarAbort;
      current.addEventListener("pointerenter", () => closeTimer.clear(), { signal });
      current.addEventListener("pointerleave", laterConceal, { signal });
      current.addEventListener("focusout", laterConceal, { signal });
    }
    if (auto === null) {
      auto = collapsedNow();
    }
    if (!edge) {
      edge = doc.createElement("button");
      edge.className = "pinkie-sidebar-edge";
      edge.type = "button";
      edge.setAttribute("aria-label", "显示侧栏");
      edge.addEventListener("pointerenter", (event) => {
        revealTimer.clear();
        if (realMove(event)) {
          revealTimer.schedule(revealIfStill, 140);
        }
      });
      edge.addEventListener("pointermove", (event) => {
        if (!peek && !revealTimer.active && realMove(event)) {
          revealTimer.schedule(revealIfStill, 140);
        }
      });
      edge.addEventListener("pointerleave", () => {
        revealTimer.clear();
        laterConceal();
      });
      edge.addEventListener("click", onEdgeClick);
      doc.body.append(edge);
    }
    if (changed && sidebarAbort) {
      const enterListeners = { capture: true, signal: sidebarAbort.signal };
      for (const target of [edge, current]) {
        target.addEventListener("keydown", onEdgeEnter, enterListeners);
        target.addEventListener("keyup", onEdgeEnter, enterListeners);
        target.addEventListener("focusout", onEdgeBlur, enterListeners);
      }
    }
    paint();
  };

  const destroy = (): void => {
    destroyed = true;
    doc.removeEventListener("click", onDocumentClick, true);
    doc.removeEventListener("keydown", onKeydown, true);
    doc.removeEventListener("keydown", onEscape);
    doc.removeEventListener("pointerdown", onPointerdown, true);
    win.removeEventListener("resize", onResize);
    doc.removeEventListener("pointermove", onDocumentPointermove);
    doc.removeEventListener("pointerover", onDocumentPointerover);
    doc.removeEventListener("pointerout", onDocumentPointerout);
    doc.removeEventListener("scroll", onDocumentScroll, true);
    closeTimer.clear();
    revealTimer.clear();
    cardTimer.clear();
    collapseTimer.clear();
    edge?.remove();
    edge = null;
    pendingEdgeFocus = null;
    heldEnterTarget = null;
    glide?.remove();
    glide = null;
    glideRow = null;
    sidebarAbort?.abort();
    sidebarAbort = null;
    if (sidebar) {
      sidebar.inert = false;
    }
    sidebar = null;
    for (const name of [
      "data-pinkie-sidebar-peek",
      "data-pinkie-sidebar-auto",
      "data-pinkie-sidebar-card",
      "data-sb-glide",
    ]) {
      root.removeAttribute(name);
    }
    peek = false;
    auto = null;
  };

  doc.addEventListener("click", onDocumentClick, true);
  doc.addEventListener("keydown", onKeydown, true);
  doc.addEventListener("keydown", onEscape);
  doc.addEventListener("pointerdown", onPointerdown, true);
  win.addEventListener("resize", onResize);
  doc.addEventListener("pointermove", onDocumentPointermove, { passive: true });
  doc.addEventListener("pointerover", onDocumentPointerover, { passive: true });
  doc.addEventListener("pointerout", onDocumentPointerout, { passive: true });
  doc.addEventListener("scroll", onDocumentScroll, { capture: true, passive: true });

  return { reconcile, destroy };
}
