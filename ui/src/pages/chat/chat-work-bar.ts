import { html, render, type TemplateResult } from "lit";

/** Decode percent-encoded paths/URLs safely so Chinese filenames stay readable. */
export function formatDisplayPath(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) {
    return "";
  }
  try {
    return decodeURIComponent(trimmed);
  } catch {
    // Partially encoded or raw '%' characters: decode only valid UTF-8 percent sequences.
    return trimmed.replace(/(?:%[0-9a-fA-F]{2})+/g, (chunk) => {
      try {
        return decodeURIComponent(chunk);
      } catch {
        return chunk;
      }
    });
  }
}

export const workBarIcons = {
  chevronRight: html`
    <svg viewBox="0 0 24 24">
      <path d="M9 18l6-6-6-6" />
    </svg>
  `,
  arrowLeft: html`
    <svg viewBox="0 0 24 24">
      <path d="M19 12H5" />
      <path d="m12 19-7-7 7-7" />
    </svg>
  `,
  arrowRight: html`
    <svg viewBox="0 0 24 24">
      <path d="M5 12h14" />
      <path d="m12 5 7 7-7 7" />
    </svg>
  `,
  reload: html`
    <svg viewBox="0 0 24 24">
      <path d="M21 12a9 9 0 1 1-9-9c2.52 0 4.93 1 6.74 2.74L21 8" />
      <path d="M21 3v5h-5" />
    </svg>
  `,
  annotate: html`
    <svg viewBox="0 0 24 24">
      <path d="M5 3a2 2 0 0 0-2 2" />
      <path d="M19 3a2 2 0 0 1 2 2" />
      <path d="M5 21a2 2 0 0 1-2-2" />
      <path d="M9 3h1" />
      <path d="M14 3h1" />
      <path d="M3 9v1" />
      <path d="M3 14v1" />
      <path d="M21 9v1" />
      <path d="M9 21h1" />
      <path d="m13 13 7 3.2-3.2 1.2-1.2 3.2L13 13Z" />
    </svg>
  `,
  arrowUpRight: html`
    <svg viewBox="0 0 24 24">
      <path d="M7 17 17 7" />
      <path d="M8 7h9v9" />
    </svg>
  `,
  moreHorizontal: html`
    <svg viewBox="0 0 24 24">
      <circle cx="12" cy="12" r="1.4" fill="currentColor" stroke="none" />
      <circle cx="6" cy="12" r="1.4" fill="currentColor" stroke="none" />
      <circle cx="18" cy="12" r="1.4" fill="currentColor" stroke="none" />
    </svg>
  `,
  expand: html`
    <svg viewBox="0 0 24 24">
      <polyline points="15 3 21 3 21 9" />
      <polyline points="9 21 3 21 3 15" />
      <line x1="21" x2="14" y1="3" y2="10" />
      <line x1="3" x2="10" y1="21" y2="14" />
    </svg>
  `,
  compress: html`
    <svg viewBox="0 0 24 24">
      <polyline points="4 14 10 14 10 20" />
      <polyline points="20 10 14 10 14 4" />
      <line x1="14" x2="21" y1="10" y2="3" />
      <line x1="3" x2="10" y1="21" y2="14" />
    </svg>
  `,
  chatBubble: html`
    <svg viewBox="0 0 24 24">
      <path d="M21 14.5a2 2 0 0 1-2 2H8l-4.5 4V5.5a2 2 0 0 1 2-2H19a2 2 0 0 1 2 2z" />
    </svg>
  `,
  minus: html`
    <svg viewBox="0 0 24 24">
      <path d="M5 12h14" />
    </svg>
  `,
} as const;

export function setButtonIcon(target: HTMLElement, glyph: TemplateResult): void {
  const slot = document.createElement("span");
  slot.className = "pinkie-work-ic";
  slot.setAttribute("aria-hidden", "true");
  render(glyph, slot);
  target.replaceChildren(slot);
}

export interface WorkBarOptions {
  path: string;
  canOpen: boolean;
  onBack: () => void;
  onForward: () => void;
  onReload: () => void;
  onOpen: () => void;
  onTogglePick?: () => void;
  onToggleMenu: (anchor: HTMLButtonElement) => void;
}

export interface WorkBarHandle {
  bar: HTMLElement;
  backBtn: HTMLButtonElement;
  fwdBtn: HTMLButtonElement;
  reloadBtn: HTMLButtonElement;
  pickBtn: HTMLButtonElement | null;
  addrText: HTMLSpanElement;
  openBtn: HTMLButtonElement;
  menuBtn: HTMLButtonElement;
  setNavState: (canBack: boolean, canForward: boolean) => void;
  setPath: (rawPath: string) => void;
  setOpenEnabled: (enabled: boolean) => void;
}

function makeIconBtn(
  label: string,
  className: string,
  glyph: TemplateResult,
  onClick: () => void,
): HTMLButtonElement {
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = className;
  btn.title = label;
  btn.setAttribute("aria-label", label);
  setButtonIcon(btn, glyph);
  btn.addEventListener("click", (event) => {
    event.preventDefault();
    onClick();
  });
  return btn;
}

export function createWorkBar(options: WorkBarOptions): WorkBarHandle {
  const bar = document.createElement("div");
  bar.className = "pinkie-work-bar";
  bar.setAttribute("role", "toolbar");
  bar.setAttribute("aria-label", "作品工具栏");

  // Left: navigation pill (← → | ↻) + 批注 pill
  const left = document.createElement("div");
  left.className = "pinkie-work-bar__left";

  const nav = document.createElement("div");
  nav.className = "pinkie-work-nav";
  const backBtn = makeIconBtn(
    "后退",
    "pinkie-work-nav__btn pinkie-work-nav__back",
    workBarIcons.arrowLeft,
    options.onBack,
  );
  const fwdBtn = makeIconBtn(
    "前进",
    "pinkie-work-nav__btn pinkie-work-nav__fwd",
    workBarIcons.arrowRight,
    options.onForward,
  );
  backBtn.disabled = true;
  fwdBtn.disabled = true;
  const divider = document.createElement("span");
  divider.className = "pinkie-work-nav__div";
  divider.setAttribute("aria-hidden", "true");
  const reloadBtn = makeIconBtn(
    "重新加载",
    "pinkie-work-nav__btn pinkie-work-nav__reload",
    workBarIcons.reload,
    options.onReload,
  );
  nav.append(backBtn, fwdBtn, divider, reloadBtn);
  left.append(nav);

  let pickBtn: HTMLButtonElement | null = null;
  if (options.onTogglePick) {
    pickBtn = document.createElement("button");
    pickBtn.type = "button";
    pickBtn.className = "pinkie-art-btn pinkie-art-pick pinkie-work-annotate";
    pickBtn.title = "点选页面区域并在浮窗里让碧琪修改";
    pickBtn.setAttribute("aria-pressed", "false");
    const ic = document.createElement("span");
    ic.className = "pinkie-work-ic";
    ic.setAttribute("aria-hidden", "true");
    render(workBarIcons.annotate, ic);
    const label = document.createElement("span");
    label.textContent = "批注";
    pickBtn.append(ic, label);
    pickBtn.addEventListener("click", (event) => {
      event.preventDefault();
      options.onTogglePick?.();
    });
    left.append(pickBtn);
  }

  // Center: decoded readable address pill + inline external open (↗)
  const center = document.createElement("div");
  center.className = "pinkie-work-bar__center";
  const addr = document.createElement("div");
  addr.className = "pinkie-work-addr";
  const addrText = document.createElement("span");
  addrText.className = "pinkie-work-addr__text";
  const decoded = formatDisplayPath(options.path);
  addrText.textContent = decoded;
  addrText.title = decoded;
  const openBtn = makeIconBtn(
    "用默认应用打开",
    "pinkie-work-addr__open",
    workBarIcons.arrowUpRight,
    options.onOpen,
  );
  openBtn.disabled = !options.canOpen;
  if (!options.canOpen) {
    openBtn.hidden = true;
  }
  addr.append(addrText, openBtn);
  center.append(addr);

  // Right: ⋯ overflow menu
  const right = document.createElement("div");
  right.className = "pinkie-work-bar__right";
  const menuBtn = makeIconBtn("更多作品操作", "pinkie-work-menu", workBarIcons.moreHorizontal, () =>
    options.onToggleMenu(menuBtn),
  );
  menuBtn.setAttribute("aria-haspopup", "menu");
  right.append(menuBtn);

  bar.append(left, center, right);

  return {
    bar,
    backBtn,
    fwdBtn,
    reloadBtn,
    pickBtn,
    addrText,
    openBtn,
    menuBtn,
    setNavState(canBack: boolean, canForward: boolean) {
      backBtn.disabled = !canBack;
      fwdBtn.disabled = !canForward;
    },
    setPath(rawPath: string) {
      const next = formatDisplayPath(rawPath);
      addrText.textContent = next;
      addrText.title = next;
    },
    setOpenEnabled(enabled: boolean) {
      openBtn.disabled = !enabled;
    },
  };
}
