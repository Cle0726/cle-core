import {
  MODE_MENU_FX_LIFETIMES,
  MODE_SIGNATURE_ANIMATION,
  WELCOME_PARTICLES,
  isModeFxReduced,
  type ModeEntry,
} from "./mode-switcher-catalog.ts";

export interface ModeSwitcherMenuController {
  syncMinimalWelcome: (mode: ModeEntry, replay?: boolean) => void;
  renderModeButton: (
    button: HTMLElement,
    mode: ModeEntry,
    opts?: {
      current?: boolean;
      force?: boolean;
      animateSwap?: boolean;
      outgoingMode?: ModeEntry | null;
    },
  ) => boolean;
  openMenu: (
    anchor: HTMLElement,
    modes: readonly ModeEntry[],
    currentModeId: string,
    onSelect: (mode: ModeEntry, option: HTMLButtonElement) => void,
    focusSelected?: boolean,
  ) => void;
  openDockMenu: (
    anchor: HTMLElement,
    modes: readonly ModeEntry[],
    currentModeId: string,
    isSplitActive: boolean,
    onOpenDock: (mode: ModeEntry) => void,
    onCloseDock: () => void,
  ) => void;
  closeMenu: (options?: { restoreFocus?: boolean }) => void;
  isMenuOpen: () => boolean;
  containsTarget: (target: EventTarget | null) => boolean;
  dispose: () => void;
}

interface ModeTransitionFx {
  warm?: (modeId: string, options: { soon: boolean }) => void;
}

const SVG_NS = "http://www.w3.org/2000/svg";
const STAR_PATH =
  "M21 3.5 25.9 15l12.4 1-9.4 8.1 2.8 12.1L21 29.8l-10.7 6.4 2.8-12.1L3.7 16l12.4-1z";
const WELCOME_MATERIALIZE_LIFETIME = 1100;
const DOCK_CLOSE_CLASS = "laolao-mode-menu__option--dock-close";
const SIGNATURE_ANIMATIONS: Readonly<Record<string, string | undefined>> = MODE_SIGNATURE_ANIMATION;

const isNode = (target: EventTarget | null): target is Node =>
  target !== null && typeof (target as Partial<Node>).nodeType === "number";

export function shouldIgnoreModeMenuKey(event: KeyboardEvent): boolean {
  return (
    event.defaultPrevented ||
    event.isComposing ||
    event.keyCode === 229 ||
    event.altKey ||
    event.ctrlKey ||
    event.metaKey ||
    (event.shiftKey && event.key !== "Tab")
  );
}

export function createModeSwitcherMenu(options: {
  win: Window & Record<string, unknown>;
  doc: Document;
}): ModeSwitcherMenuController {
  const { win, doc } = options;
  const root = doc.documentElement;
  const timers = new Set<number>();
  const frames = new Set<number>();
  const modeSignatureCleanup = new Map<HTMLElement, () => void>();
  let menu: HTMLDivElement | null = null;
  let menuAnchor: HTMLElement | null = null;
  let classicModeMenu = false;

  const fxReduced = (): boolean => isModeFxReduced(win);

  const later = (callback: () => void, delay: number): number => {
    const id = win.setTimeout(() => {
      timers.delete(id);
      callback();
    }, delay);
    timers.add(id);
    return id;
  };

  const syncMinimalWelcome = (mode: ModeEntry, replay = false): void => {
    doc.querySelectorAll<HTMLElement>(".agent-chat__welcome").forEach((welcome) => {
      welcome.setAttribute("data-laolao-minimal-welcome", "1");
      welcome.classList.add("laolao-welcome-minimal");
      const created = welcome.querySelector(".laolao-welcome-minimal__particles") === null;
      if (created) {
        const particles = doc.createElement("span");
        particles.className = "laolao-welcome-particles laolao-welcome-minimal__particles";
        particles.setAttribute("aria-hidden", "true");
        for (const [x, y, size, delay] of WELCOME_PARTICLES) {
          const dot = doc.createElement("i");
          dot.style.setProperty("--particle-x", `${x}px`);
          dot.style.setProperty("--particle-y", `${y}px`);
          dot.style.setProperty("--particle-size", `${size}px`);
          dot.style.setProperty("--particle-delay", `${delay}ms`);
          particles.append(dot);
        }
        welcome.append(particles);
      }
      const isMode = (): boolean => welcome.getAttribute("data-laolao-welcome-mode") === mode.id;
      if (!created && isMode() && !replay) {
        return;
      }
      welcome.setAttribute("data-laolao-welcome-mode", mode.id);
      if (replay) {
        welcome.classList.remove("laolao-welcome--materializing");
      }
      const frame = win.requestAnimationFrame(() => {
        frames.delete(frame);
        if (!isMode()) {
          return;
        }
        welcome.classList.add("laolao-welcome--materializing");
        later(() => {
          if (isMode()) {
            welcome.classList.remove("laolao-welcome--materializing");
          }
        }, WELCOME_MATERIALIZE_LIFETIME);
      });
      frames.add(frame);
    });
  };

  const createPortraitImage = (src: string | null | undefined): HTMLImageElement | null => {
    if (!src) {
      return null;
    }
    const avatar = doc.createElement("img");
    avatar.src = src;
    avatar.alt = "";
    avatar.draggable = false;
    return avatar;
  };

  const createModePortrait = (mode: ModeEntry, current: boolean): HTMLSpanElement => {
    const portrait = doc.createElement("span");
    portrait.className = current
      ? "laolao-mode-button__portrait is-current"
      : "laolao-mode-button__portrait";
    portrait.dataset.mode = mode.id;
    portrait.setAttribute("aria-hidden", "true");
    const halo = doc.createElement("span");
    halo.className = "laolao-mode-button__halo";
    const fx = doc.createElement("span");
    fx.className = "laolao-mode-button__fx";
    const layers: Element[] = [halo, fx];
    if (mode.id === "thinking") {
      const bubbles = doc.createElement("span");
      bubbles.className = "laolao-mode-button__fx-bubbles";
      bubbles.setAttribute("aria-hidden", "true");
      bubbles.append(doc.createElement("i"), doc.createElement("i"), doc.createElement("i"));
      layers.push(bubbles);
    }
    // SVGAnimatedString is readonly in WebKit, so set the class attribute.
    const star = doc.createElementNS(SVG_NS, "svg");
    star.setAttribute("class", "laolao-mode-button__fx-star");
    star.setAttribute("viewBox", "0 0 42 42");
    star.setAttribute("aria-hidden", "true");
    const starPath = doc.createElementNS(SVG_NS, "path");
    starPath.setAttribute("pathLength", "96");
    starPath.setAttribute("d", STAR_PATH);
    star.append(starPath);
    layers.push(star);
    const avatar = createPortraitImage(mode.avatarSmall);
    portrait.append(...layers, ...(avatar ? [avatar] : []));
    return portrait;
  };

  const renderModeButton: ModeSwitcherMenuController["renderModeButton"] = (
    button,
    mode,
    { current = false, force = false, animateSwap = false, outgoingMode = null } = {},
  ) => {
    const currentPortrait = button.querySelector(".laolao-mode-button__portrait");
    const isCurrent =
      mode.plain && !currentPortrait
        ? button.dataset.plainCurrent === "1"
        : (currentPortrait?.classList.contains("is-current") ?? false);
    if (
      !force &&
      button.dataset.mode === mode.id &&
      button.querySelector(".laolao-mode-button__label") &&
      isCurrent === current
    ) {
      return false;
    }

    const previousImage = currentPortrait?.querySelector("img");
    const leaving =
      animateSwap && !fxReduced()
        ? (createPortraitImage(outgoingMode?.avatarSmall) ??
          (previousImage ? (previousImage.cloneNode(true) as HTMLImageElement) : null))
        : null;
    const portrait = createModePortrait(mode, current);
    if (leaving) {
      leaving.className = "laolao-mode-button__portrait-leaving";
      portrait.append(leaving);
      portrait.classList.add("laolao-mode-button__portrait--fx-swap");
      let cleaned = false;
      const cleanSwap = (): void => {
        if (!cleaned) {
          cleaned = true;
          leaving.remove();
          portrait.classList.remove("laolao-mode-button__portrait--fx-swap");
        }
      };
      portrait.addEventListener("animationend", (event) => {
        if (event.target === leaving) {
          cleanSwap();
        }
      });
      later(cleanSwap, MODE_MENU_FX_LIFETIMES.swap);
    }

    button.dataset.mode = mode.id;
    const label = doc.createElement("span");
    label.className = "laolao-mode-button__label";
    label.textContent = mode.label;
    const arrow = doc.createElement("span");
    arrow.className = "laolao-mode-button__arrow";
    arrow.setAttribute("aria-hidden", "true");
    if (mode.plain) {
      button.classList.add("laolao-mode-button--plain");
      button.dataset.plainCurrent = current ? "1" : "0";
      button.replaceChildren(label, arrow);
      return true;
    }
    if (button.dataset.plainCurrent !== undefined) {
      button.classList.remove("laolao-mode-button--plain");
      delete button.dataset.plainCurrent;
    }
    button.replaceChildren(portrait, label, arrow);
    return true;
  };

  const replayModeSignature = (option: HTMLButtonElement): void => {
    if (fxReduced() || option.classList.contains(DOCK_CLOSE_CLASS)) {
      return;
    }
    modeSignatureCleanup.get(option)?.();
    option.classList.remove("laolao-mode-menu__option--fx-playing");
    void option.offsetWidth;
    option.classList.add("laolao-mode-menu__option--fx-playing");
    const onAnimationEnd = (event: AnimationEvent): void => {
      if (
        event.target === option.querySelector(".laolao-mode-button__portrait") &&
        event.animationName === SIGNATURE_ANIMATIONS[option.dataset.mode ?? ""]
      ) {
        clean();
      }
    };
    const clean = (): void => {
      if (modeSignatureCleanup.get(option) !== clean) {
        return;
      }
      option.classList.remove("laolao-mode-menu__option--fx-playing");
      option.removeEventListener("animationend", onAnimationEnd);
      win.clearTimeout(timeoutId);
      timers.delete(timeoutId);
      modeSignatureCleanup.delete(option);
    };
    option.addEventListener("animationend", onAnimationEnd);
    modeSignatureCleanup.set(option, clean);
    const timeoutId = later(clean, MODE_MENU_FX_LIFETIMES.action);
  };

  const prepareModeMenuOption = (
    option: HTMLButtonElement,
    mode: ModeEntry,
    index: number,
    current = false,
  ): void => {
    option.style.setProperty("--laolao-mode-fx-delay", `${index * 40}ms`);
    renderModeButton(option, mode, { current });
    const warm = (): void => {
      if (!mode.plain && root.getAttribute("data-laolao-mode") !== "metre") {
        const fx = win.PinkieModeTransitionFx as ModeTransitionFx | undefined;
        fx?.warm?.(mode.id, { soon: true });
      }
    };
    const replay = (): void => replayModeSignature(option);
    option.addEventListener("pointerenter", warm, { once: true });
    option.addEventListener("focus", warm, { once: true });
    option.addEventListener("pointerenter", replay);
    option.addEventListener("focus", replay);
  };

  const closeMenu: ModeSwitcherMenuController["closeMenu"] = ({ restoreFocus } = {}) => {
    const anchor = restoreFocus && menu?.contains(doc.activeElement) ? menuAnchor : null;
    win.removeEventListener("keydown", onModeMenuKey, true);
    doc.removeEventListener("focusin", closeOnFocusOutside);
    classicModeMenu = false;
    menu?.remove();
    menu = null;
    menuAnchor?.setAttribute("aria-expanded", "false");
    menuAnchor = null;
    if (anchor?.isConnected && doc.activeElement === doc.body) {
      anchor.focus({ preventScroll: true });
    }
  };

  const closeOnFocusOutside = (event: FocusEvent): void => {
    if (
      classicModeMenu &&
      isNode(event.target) &&
      !menu?.contains(event.target) &&
      !menuAnchor?.contains(event.target)
    ) {
      closeMenu();
    }
  };
  const onModeMenuKey = (event: KeyboardEvent): void => {
    if (!menu || shouldIgnoreModeMenuKey(event)) {
      return;
    }
    const items = Array.from(menu.querySelectorAll<HTMLButtonElement>('[role="menuitemradio"]'));
    const index = items.findIndex((option) => option === event.target);
    const count = items.length;
    if (!count || (index < 0 && event.target !== menuAnchor)) {
      return;
    }
    if (event.key === "Tab" && classicModeMenu) {
      closeMenu({ restoreFocus: index >= 0 });
      return;
    }
    let next: number;
    switch (event.key) {
      case "Home":
        next = 0;
        break;
      case "End":
        next = count - 1;
        break;
      case "ArrowDown":
        next = (index + 1) % count;
        break;
      case "ArrowUp":
        next = index <= 0 ? count - 1 : index - 1;
        break;
      case "Escape":
        event.preventDefault();
        event.stopPropagation();
        closeMenu({ restoreFocus: true });
        return;
      default:
        return;
    }
    event.preventDefault();
    event.stopPropagation();
    items[next]?.focus({ preventScroll: true });
  };

  const createMenu = (extraClasses: readonly string[], label: string): HTMLDivElement => {
    const element = doc.createElement("div");
    element.classList.add(
      "laolao-mode-menu",
      ...extraClasses,
      "laolao-mode-menu--fx",
      "laolao-mode-menu--fx-opening",
    );
    element.setAttribute("role", "menu");
    element.setAttribute("aria-label", label);
    return element;
  };

  const createOption = (className: string, role?: string): HTMLButtonElement => {
    const option = doc.createElement("button");
    option.type = "button";
    option.className = className;
    if (role) {
      option.setAttribute("role", role);
    }
    return option;
  };

  const mountMenu = (opened: HTMLDivElement, anchor: HTMLElement, left: number): void => {
    opened.style.left = `${left}px`;
    opened.style.top = `${anchor.getBoundingClientRect().bottom + 7}px`;
    doc.body.append(opened);
    menu = opened;
    menuAnchor = anchor;
    anchor.setAttribute("aria-expanded", "true");
    later(
      () => opened.classList.remove("laolao-mode-menu--fx-opening"),
      MODE_MENU_FX_LIFETIMES.entry,
    );
  };

  const openMenu: ModeSwitcherMenuController["openMenu"] = (
    anchor,
    modes,
    currentModeId,
    onSelect,
    focusSelected = false,
  ) => {
    if (menu) {
      closeMenu();
      return;
    }
    const metre = root.getAttribute("data-laolao-mode") === "metre";
    const opened = createMenu([], metre ? "选择工作模式" : "选择碧琪的工作模式");
    modes.forEach((mode, index) => {
      const option = createOption("laolao-mode-menu__option", "menuitemradio");
      option.setAttribute("aria-checked", String(mode.id === currentModeId));
      prepareModeMenuOption(option, mode, index, mode.id === currentModeId);
      option.addEventListener("click", () => onSelect(mode, option));
      opened.append(option);
    });
    mountMenu(opened, anchor, Math.max(8, anchor.getBoundingClientRect().left));
    classicModeMenu = currentModeId !== "metre";
    win.addEventListener("keydown", onModeMenuKey, true);
    doc.addEventListener("focusin", closeOnFocusOutside);
    if (focusSelected) {
      opened
        .querySelector<HTMLButtonElement>('[aria-checked="true"]')
        ?.focus({ preventScroll: true });
    }
  };

  const openDockMenu: ModeSwitcherMenuController["openDockMenu"] = (
    anchor,
    modes,
    currentModeId,
    isSplitActive,
    onOpenDock,
    onCloseDock,
  ) => {
    if (menu) {
      closeMenu();
      return;
    }
    const opened = createMenu(["laolao-mode-menu--workspace-dock"], "选择要在右侧分屏打开的模式");
    modes
      .filter((mode) => mode.id !== currentModeId)
      .forEach((mode, index) => {
        const option = createOption("laolao-mode-menu__option", "menuitem");
        option.setAttribute("aria-label", `在右侧分屏打开${mode.label}`);
        prepareModeMenuOption(option, mode, index);
        option.addEventListener("click", () => onOpenDock(mode));
        opened.append(option);
      });
    // The companion has no native title bar; its sole close action lives here.
    if (isSplitActive) {
      const close = createOption(`laolao-mode-menu__option ${DOCK_CLOSE_CLASS}`);
      close.textContent = "关闭右侧分屏";
      close.setAttribute("aria-label", "关闭右侧分屏");
      close.addEventListener("click", () => onCloseDock());
      opened.append(close);
    }
    const bounds = anchor.getBoundingClientRect();
    mountMenu(opened, anchor, Math.min(Math.max(8, bounds.right - 150), win.innerWidth - 168));
  };

  return {
    syncMinimalWelcome,
    renderModeButton,
    openMenu,
    openDockMenu,
    closeMenu,
    isMenuOpen: () => menu !== null,
    containsTarget: (target) => menu !== null && isNode(target) && menu.contains(target),
    dispose: () => {
      timers.forEach((id) => win.clearTimeout(id));
      timers.clear();
      frames.forEach((frame) => win.cancelAnimationFrame(frame));
      frames.clear();
      modeSignatureCleanup.forEach((clean) => clean());
      modeSignatureCleanup.clear();
      closeMenu();
    },
  };
}
