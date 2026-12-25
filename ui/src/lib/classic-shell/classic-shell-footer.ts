import { getClassicShellMode, type ClassicShellModeId } from "./classic-shell.ts";

export interface ClassicShellFooterController {
  ensureFooterBrand: (modeId: ClassicShellModeId) => void;
  ensureFooterMenu: (modeId: ClassicShellModeId) => void;
  positionFooterMenu: () => void;
  closeFooterMenu: () => void;
  ensureComposerBrand: () => void;
  handlePointerDown: (target: EventTarget | null) => void;
  dispose: () => void;
}

interface FooterAction {
  key: string;
  selectors: string;
  label: (node: Element) => string;
  icon: string;
}

type Callable = (...args: unknown[]) => unknown;

interface FooterMembershipHook {
  current?: () => unknown;
  menuRow?: (close: () => void) => HTMLElement | null;
}

const SETTINGS_LABEL = "碧琪设置";
const MENU_LABEL = "更多工具";
const DEFAULT_COMPOSER_HINT = "给碧琪发消息";
const MORE_ICON =
  '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="6" cy="12" r="1.25"></circle><circle cx="12" cy="12" r="1.25"></circle><circle cx="18" cy="12" r="1.25"></circle></svg>';
const PRESENTATION_MODES: ReadonlySet<string> = new Set([
  "chat",
  "project",
  "thinking",
  "learning",
]);
const KNOWN_MODES: ReadonlySet<string> = new Set([
  "chat",
  "project",
  "thinking",
  "learning",
  "unrestricted",
  "metre",
]);

/* Keep the always-visible footer deliberately small. Native controls stay
   mounted (and therefore keep their original listeners/state), while this
   overflow menu forwards to them. Nothing is removed or reimplemented. */
const footerSecondaryActions: readonly FooterAction[] = [
  {
    key: "fullscreen",
    selectors: "#pinkie-window-fullscreen",
    label: (node) => node.getAttribute("aria-label")?.replace(/\s*\([^)]*\)\s*$/, "") || "全屏显示",
    icon: '<path d="M8.5 4.5h-4v4M15.5 4.5h4v4M8.5 19.5h-4v-4M15.5 19.5h4v-4"></path>',
  },
  {
    key: "theme",
    selectors:
      '.theme-mode-toggle, [aria-label^="颜色模式"], [title^="颜色模式"], [aria-label^="配色"]',
    label: (node) => {
      const label = node.getAttribute("aria-label") || node.getAttribute("title") || "";
      const mode = /系统|system/i.test(label)
        ? "跟随系统"
        : /深色|dark/i.test(label)
          ? "深色"
          : /浅|light/i.test(label)
            ? "浅色"
            : "配色";
      return `外观 · ${mode}`;
    },
    icon: '<path d="M19 14.5A7 7 0 0 1 9.5 5a7.5 7.5 0 1 0 9.5 9.5Z"></path>',
  },
  {
    key: "pair",
    selectors: '.sidebar-pair-mobile, [aria-label*="配对移动设备"], [title*="配对移动设备"]',
    label: () => "配对移动设备",
    icon: '<rect x="7.5" y="3" width="9" height="18" rx="2"></rect><path d="M10.5 17.5h3"></path>',
  },
  {
    key: "memory",
    selectors: ".laolao-memory-entry",
    label: () => "长期记忆",
    icon: '<path d="M6 4.5h9a3 3 0 0 1 3 3v12H8a2 2 0 0 1-2-2v-13Z"></path><path d="M8 19.5a2 2 0 0 1 2-2h8M9.5 8h5M9.5 11h5"></path>',
  },
  {
    key: "docs",
    selectors:
      '.sidebar-shell__footer a[href*="docs.openclaw.ai"], .sidebar-shell__footer [aria-label="文档"]',
    label: () => "帮助文档",
    icon: '<path d="M6 3.5h8l4 4v13H6z"></path><path d="M14 3.5v4h4M9 12h6M9 15h6"></path>',
  },
  {
    key: "update",
    selectors: "#pinkie-manual-update",
    label: () => "检查更新",
    icon: '<path d="M18.5 8A7 7 0 1 0 19 14"></path><path d="M18.5 3.5V8h-4.5"></path>',
  },
  {
    key: "presentation",
    selectors: "#pinkie-laser-entry",
    label: () => "演示工具",
    icon: '<path d="M4 20 14 10M13 4l1-2 1 2 2 1-2 1-1 2-1-2-2-1zM18 13l.7-1.4.7 1.4 1.4.7-1.4.7-.7 1.4-.7-1.4-1.4-.7z"></path>',
  },
  {
    key: "presentation-settings",
    selectors: "#pinkie-laser-entry",
    label: () => "演示工具设置",
    icon: '<circle cx="12" cy="12" r="3"></circle><path d="M12 3v2M12 19v2M3 12h2M19 12h2M5.6 5.6 7 7M17 17l1.4 1.4M18.4 5.6 17 7M7 17l-1.4 1.4"></path>',
  },
];

const isCallable = (value: unknown): value is Callable => typeof value === "function";
const isNode = (target: EventTarget | null): target is Node =>
  target !== null && "nodeType" in target;
const isKnownMode = (value: string | null): value is ClassicShellModeId =>
  value !== null && KNOWN_MODES.has(value);
const asHtml = (node: Element | null): HTMLElement | null =>
  node !== null && "dataset" in node ? (node as HTMLElement) : null;

const callMethod = (holder: unknown, name: string, ...args: unknown[]): unknown => {
  if (typeof holder !== "object" || holder === null) {
    return undefined;
  }
  const method: unknown = (holder as Record<string, unknown>)[name];
  return isCallable(method) ? method.call(holder, ...args) : undefined;
};

const footerItemFor = (node: Element): Element => {
  const group = node.closest(".sidebar-footer-actions") ?? node.closest(".sidebar-footer-bar");
  if (!group) {
    return node;
  }
  let item = node;
  while (item.parentElement && item.parentElement !== group) {
    item = item.parentElement;
  }
  return item.parentElement === group ? item : node;
};

const pageLabel = (label: string, isHome: boolean): string =>
  isHome
    ? "概览"
    : /^Workboard$/i.test(label)
      ? "工作板"
      : /^Logbook$/i.test(label)
        ? "日志本"
        : label;

export function createClassicShellFooter(options: {
  win: Window & Record<string, unknown>;
  doc: Document;
}): ClassicShellFooterController {
  const { win, doc } = options;
  let currentMode: ClassicShellModeId | null = null;
  let footerMenu: HTMLDivElement | null = null;
  let footerMenuButton: HTMLButtonElement | null = null;

  const asset = (path: string): string => {
    const resolve = win["__pinkieAsset"];
    if (!isCallable(resolve)) {
      return path;
    }
    const result = resolve(path);
    return typeof result === "string" ? result : path;
  };

  const ensureFooterBrand = (modeId: ClassicShellModeId): void => {
    currentMode = modeId;
    const button = doc.querySelector(".sidebar-shell__footer .sidebar-identity-card");
    if (!button) {
      return;
    }
    button.setAttribute("aria-label", SETTINGS_LABEL);
    button.setAttribute("title", SETTINGS_LABEL);
    const name = button.querySelector(".sidebar-identity-card__name");
    if (name) {
      name.textContent = SETTINGS_LABEL;
      name.setAttribute("title", SETTINGS_LABEL);
    }
    const avatar = button.querySelector(".viewer-avatar--footer");
    if (!avatar) {
      return;
    }
    avatar.setAttribute("aria-label", SETTINGS_LABEL);
    let image = avatar.querySelector<HTMLImageElement>(
      ":scope > img.laolao-classic-account-avatar",
    );
    if (!image) {
      image = doc.createElement("img");
      image.className = "laolao-classic-account-avatar";
      image.alt = "";
      image.draggable = false;
      avatar.replaceChildren(image);
    }
    const src = asset(getClassicShellMode(modeId).avatarAsset);
    if (image.getAttribute("src") !== src) {
      image.setAttribute("src", src);
    }
  };

  const closeFooterMenu = (restoreFocus = false): void => {
    if (!footerMenu || !footerMenuButton || footerMenu.hidden) {
      return;
    }
    if (
      restoreFocus &&
      footerMenuButton.isConnected &&
      !footerMenuButton.hidden &&
      footerMenuButton.getAttribute("aria-expanded") === "true"
    ) {
      footerMenuButton.focus({ preventScroll: true });
    }
    footerMenu.hidden = true;
    footerMenu.removeAttribute("tabindex");
    footerMenuButton.setAttribute("aria-expanded", "false");
  };

  const positionFooterMenu = (): void => {
    if (!footerMenu || !footerMenuButton || footerMenu.hidden) {
      return;
    }
    const rect = footerMenuButton.getBoundingClientRect();
    const width = 190;
    const bottom = Math.max(8, win.innerHeight - rect.top + 8);
    footerMenu.style.left = `${Math.max(8, Math.min(rect.left, win.innerWidth - width - 8))}px`;
    footerMenu.style.bottom = `${bottom}px`;
    footerMenu.style.maxHeight = `${Math.max(140, win.innerHeight - bottom - 12)}px`;
  };

  const actionNode = (spec: FooterAction): Element | null => {
    const candidates = Array.from(doc.querySelectorAll(spec.selectors)).filter(
      (node) => !node.closest(".laolao-footer-overflow"),
    );
    // Topbar and sidebar may both render the same native toggle. Fold the
    // footer's own control so a topbar copy cannot leave it visible twice.
    return (
      candidates.find((node) => node.closest(".sidebar-shell__footer")) ?? candidates[0] ?? null
    );
  };

  const actionRow = (spec: FooterAction, original: Element): HTMLButtonElement => {
    const row = doc.createElement("button");
    row.type = "button";
    row.className = "laolao-footer-overflow__item";
    row.dataset.action = spec.key;
    row.setAttribute("role", "menuitem");
    row.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true">${spec.icon}</svg><span></span>`;
    const span = row.querySelector("span");
    if (span) {
      span.textContent = spec.label(original);
    }
    row.disabled = original.matches(":disabled");
    row.addEventListener("click", () => {
      closeFooterMenu();
      if (spec.key === "presentation-settings") {
        callMethod(win["__laolaoLaser"], "openSettings", footerMenuButton);
      } else {
        asHtml(original)?.click();
      }
    });
    return row;
  };

  const pageRow = (page: Element, label: string): HTMLButtonElement => {
    const row = doc.createElement("button");
    row.type = "button";
    row.className = "laolao-footer-overflow__item laolao-footer-overflow__page";
    row.setAttribute("role", "menuitem");
    const svg = page.querySelector("svg");
    if (svg) {
      const icon = svg.cloneNode(true) as SVGSVGElement;
      icon.setAttribute("aria-hidden", "true");
      row.append(icon);
    }
    const span = doc.createElement("span");
    span.textContent = label;
    row.append(span);
    row.addEventListener("click", () => {
      closeFooterMenu();
      asHtml(page)?.click();
    });
    return row;
  };

  const renderFooterMenu = (build = true): number => {
    if (!footerMenu) {
      return 0;
    }
    const rows: HTMLElement[] = [];
    let actionCount = 0;
    const presentationAllowed = currentMode !== null && PRESENTATION_MODES.has(currentMode);
    for (const spec of footerSecondaryActions) {
      const original = actionNode(spec);
      if (!original) {
        continue;
      }
      const originalItem = asHtml(footerItemFor(original));
      const isPresentation = spec.key.startsWith("presentation");
      if (isPresentation && !presentationAllowed) {
        if (originalItem?.dataset.laolaoPolishSecondary === "1") {
          delete originalItem.dataset.laolaoFooterSecondary;
          delete originalItem.dataset.laolaoPolishSecondary;
        }
        continue;
      }
      if (originalItem && originalItem.dataset.laolaoFooterSecondary !== "1") {
        originalItem.dataset.laolaoFooterSecondary = "1";
      }
      if (isPresentation && originalItem && originalItem.dataset.laolaoPolishSecondary !== "1") {
        originalItem.dataset.laolaoPolishSecondary = "1";
      }
      actionCount++;
      if (build) {
        rows.push(actionRow(spec, original));
      }
    }
    // 概览 and the 更多 pages left the top of the sidebar (Claude App keeps
    // nothing above 新会话); they live here now so every page stays reachable.
    const nav = doc.querySelector("aside.sidebar .sidebar-nav");
    const moreSection = asHtml(
      nav?.querySelector(":scope > .nav-section.nav-section--more") ?? null,
    );
    if (
      moreSection?.classList.contains("nav-section--collapsed") &&
      !moreSection.dataset.laolaoOpened
    ) {
      moreSection.dataset.laolaoOpened = "1";
      asHtml(moreSection.querySelector(":scope > .nav-section__label"))?.click();
    }
    const home =
      doc.querySelector('aside.sidebar .sidebar-nav a.nav-item[href$="/overview"]') ??
      doc.querySelector("aside.sidebar .nav-item--home");
    const moreItems = moreSection
      ? Array.from(
          moreSection.querySelectorAll(
            ".nav-section__items a[href], .nav-section__items .nav-item",
          ),
        )
      : [];
    const pages = [home, ...moreItems].filter(
      (node, index, list): node is Element => node !== null && list.indexOf(node) === index,
    );
    const mem = (win["Pinkie"] as { membership?: FooterMembershipHook } | undefined)?.membership;
    if (!build) {
      return actionCount + pages.length + (mem?.current?.() ? 1 : 0);
    }
    if (pages.length) {
      const divider = doc.createElement("div");
      divider.className = "laolao-footer-overflow__divider";
      divider.setAttribute("role", "separator");
      rows.push(divider);
    }
    for (const page of pages) {
      const label = (
        page.querySelector(".nav-item__text")?.textContent ||
        page.textContent ||
        ""
      ).trim();
      if (!label || /^(?:实例|节点|梦境)$/.test(label)) {
        continue;
      } // S11
      rows.push(pageRow(page, pageLabel(label, page === home)));
    }
    const mRow = mem?.menuRow?.(() => closeFooterMenu());
    if (mRow) {
      rows.unshift(mRow);
    }
    footerMenu.replaceChildren(...rows);
    return rows.length;
  };

  const menuItems = (menu: HTMLElement) =>
    Array.from(
      menu.querySelectorAll<HTMLButtonElement>(
        ':scope > button[role="menuitem"]:enabled:not([hidden], [inert], [aria-disabled="true"])',
      ),
    ).filter(
      (item) =>
        !item.closest('[inert], [aria-hidden="true"]') &&
        item.getClientRects().length > 0 &&
        win.getComputedStyle(item).visibility === "visible" &&
        win.getComputedStyle(item).display !== "none",
    );

  const focusMenuEdge = (menu: HTMLElement, edge: 0 | -1): void => {
    const item = menuItems(menu).at(edge);
    if (item) {
      item.focus();
    } else {
      // As in the Product menu, no available row must still leave a keyboard
      // close path. The tabindex is temporary and cleared on close.
      menu.tabIndex = -1;
      menu.focus();
    }
  };

  const showFooterMenu = (): boolean => {
    if (!footerMenu || !footerMenuButton || !renderFooterMenu()) {
      return false;
    }
    footerMenu.hidden = false;
    footerMenuButton.setAttribute("aria-expanded", "true");
    for (const tooltip of Array.from(doc.querySelectorAll(".pinkie-sidebar-tooltip"))) {
      tooltip.remove();
    }
    positionFooterMenu();
    footerMenu.scrollTop = 0;
    return true;
  };

  const blocked = (event: KeyboardEvent): boolean =>
    currentMode === "metre" ||
    event.defaultPrevented ||
    event.isComposing ||
    event.keyCode === 229 ||
    event.altKey ||
    event.ctrlKey ||
    event.metaKey;

  const onMenuKey = (event: KeyboardEvent): void => {
    const menu = footerMenu;
    if (
      !menu?.isConnected ||
      menu.hidden ||
      footerMenuButton?.getAttribute("aria-expanded") !== "true" ||
      event.currentTarget !== menu ||
      event.target !== doc.activeElement ||
      blocked(event)
    ) {
      return;
    }
    if (event.key === "Tab") {
      closeFooterMenu(true);
      return;
    }
    if (!["ArrowDown", "ArrowUp", "Home", "End", "Escape"].includes(event.key)) {
      return;
    }
    const items = menuItems(menu);
    const index = items.findIndex((item) => item === event.target);
    if (
      index < 0 &&
      event.target !== menu &&
      !(
        event.target instanceof HTMLElement &&
        event.target.parentElement === menu &&
        event.target.getAttribute("role") === "menuitem"
      )
    ) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    if (event.key === "Escape") {
      closeFooterMenu(true);
      return;
    }
    const offset = event.key === "ArrowDown" ? index + 1 : Math.max(0, index) - 1;
    items
      .at(
        event.key === "Home"
          ? 0
          : event.key === "End"
            ? -1
            : (offset + items.length) % items.length,
      )
      ?.focus();
  };

  const onTriggerKey = (event: KeyboardEvent): void => {
    if (
      event.currentTarget !== footerMenuButton ||
      event.target !== doc.activeElement ||
      !footerMenuButton?.isConnected ||
      footerMenuButton.hidden ||
      !footerMenu ||
      blocked(event)
    ) {
      return;
    }
    if (event.key === "Tab") {
      closeFooterMenu();
      return;
    }
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    if (footerMenu.hidden && !showFooterMenu()) {
      return;
    }
    focusMenuEdge(footerMenu, event.key === "ArrowUp" ? -1 : 0);
  };

  const toggleFooterMenu = (event: MouseEvent): void => {
    event.preventDefault();
    event.stopPropagation();
    if (!footerMenu || !footerMenuButton) {
      return;
    }
    if (!footerMenu.hidden) {
      closeFooterMenu();
      return;
    }
    if (!showFooterMenu()) {
      return;
    }
    // The menu is appended to body, not next to the trigger in tab order.
    const trigger = footerMenuButton;
    if (
      currentMode !== "metre" &&
      event.detail === 0 &&
      event.currentTarget === trigger &&
      doc.activeElement === trigger
    ) {
      focusMenuEdge(footerMenu, 0);
    }
  };

  const ensureFooterMenu = (modeId: ClassicShellModeId): void => {
    currentMode = modeId;
    const footer = doc.querySelector(".sidebar-shell__footer");
    const host =
      footer?.querySelector(".sidebar-footer-actions") ??
      footer?.querySelector(".sidebar-footer-bar");
    if (!footer || !host) {
      closeFooterMenu();
      return;
    }
    if (!footerMenu || !footerMenu.isConnected) {
      footerMenu = doc.createElement("div");
      footerMenu.className = "laolao-footer-overflow";
      footerMenu.setAttribute("role", "menu");
      footerMenu.setAttribute("aria-label", MENU_LABEL);
      footerMenu.hidden = true;
      footerMenu.addEventListener("keydown", onMenuKey);
      doc.body.append(footerMenu);
    }
    if (!footerMenuButton || !footerMenuButton.isConnected) {
      footerMenuButton = doc.createElement("button");
      footerMenuButton.type = "button";
      footerMenuButton.className = "sidebar-brand__icon sidebar-footer-icon laolao-footer-more";
      footerMenuButton.setAttribute("aria-label", MENU_LABEL);
      footerMenuButton.setAttribute("title", MENU_LABEL);
      footerMenuButton.setAttribute("aria-haspopup", "menu");
      footerMenuButton.setAttribute("aria-expanded", String(!footerMenu.hidden));
      const markup = callMethod(win["PinkieIcons"], "markup", "more");
      footerMenuButton.innerHTML = typeof markup === "string" && markup ? markup : MORE_ICON;
      footerMenuButton.addEventListener("click", toggleFooterMenu);
      footerMenuButton.addEventListener("keydown", onTriggerKey);
      host.append(footerMenuButton);
    }
    const hidden = renderFooterMenu(false) === 0;
    if (footerMenuButton.hidden !== hidden) {
      footerMenuButton.hidden = hidden;
    }
    if (!footerMenu.hidden) {
      positionFooterMenu();
    }
  };

  // 输入框提示按模式换成碧琪的口吻；不带「先生」「老板」之类的称呼（用户想被怎么叫由人设按 USER.md 决定）。
  const ensureComposerBrand = (): void => {
    const attr = doc.documentElement.getAttribute("data-laolao-mode");
    const hint = isKnownMode(attr) ? getClassicShellMode(attr).composerHint : DEFAULT_COMPOSER_HINT;
    for (const input of Array.from(
      doc.querySelectorAll(".agent-chat__composer-shell textarea, .agent-chat__input textarea"),
    )) {
      if (input.getAttribute("placeholder") !== hint) {
        input.setAttribute("placeholder", hint);
      }
    }
  };

  const handlePointerDown = (target: EventTarget | null): void => {
    if (!footerMenu || footerMenu.hidden) {
      return;
    }
    const inside = (el: Element | null): boolean =>
      el !== null && isNode(target) && el.contains(target);
    if (!inside(footerMenu) && !inside(footerMenuButton)) {
      closeFooterMenu();
    }
  };

  // Both refs only ever hold elements this controller created, so removing them is safe.
  const dispose = (): void => {
    closeFooterMenu();
    footerMenuButton?.removeEventListener("click", toggleFooterMenu);
    footerMenuButton?.removeEventListener("keydown", onTriggerKey);
    footerMenu?.remove();
    footerMenuButton?.remove();
    footerMenu = null;
    footerMenuButton = null;
  };

  return {
    ensureFooterBrand,
    ensureFooterMenu,
    positionFooterMenu,
    closeFooterMenu,
    ensureComposerBrand,
    handlePointerDown,
    dispose,
  };
}
