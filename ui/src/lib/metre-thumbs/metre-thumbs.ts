/* Metre 输入框图片缩略条：点开放大。
 * 输入框上方的附件条（.chat-attachments-preview > .chat-attachment-thumb > img）
 * 只画缩略图；这里把图片补成可 Tab 的按钮，并在点击 / 回车 / 空格时交给外部看图器打开。
 * 只读 data-laolao-mode="metre" 生效；离开 Metre 时把补上的属性原样拿掉。
 * 模块加载零副作用：监听只在 attach() 时挂到传入的 win 上。
 */

export const THUMB =
  ".chat-attachments-preview .chat-attachment-thumb:not(.chat-attachment-thumb--file)";
export const LABEL = "点开放大";
export const MARK = "pkMetreThumb";
export const ATTRS = ["tabindex", "role", "aria-label", "title"] as const;
export const VIEWER_ALT = "输入框里的图片";

const MODE_ATTR = "data-laolao-mode";
const MODE_VALUE = "metre";
const REMOVE = ".chat-attachment-remove";
const PREVIEW = ".chat-attachments-preview";
const TYPING = 'textarea, input, [contenteditable="true"]';

export interface MetreThumbViewer {
  open?: (src: string, alt?: string) => void;
}

export interface MetreThumbDeps {
  doc: Document;
  win: Window;
  getViewer?: () => MetreThumbViewer | null | undefined;
}

export interface MetreThumbHit {
  cell: Element;
  img: HTMLImageElement;
  source: string;
}

export interface MetreThumbs {
  thumbOf: (target: EventTarget | null) => MetreThumbHit | null;
  open: (hit: MetreThumbHit) => boolean;
  arm: () => void;
  disarm: () => void;
  attach: () => void;
  detach: () => void;
}

function closestOf(target: EventTarget | null, selector: string): Element | null {
  if (!target) {
    return null;
  }
  const candidate = target as { closest?: (query: string) => Element | null };
  if (typeof candidate.closest !== "function") {
    return null;
  }
  return candidate.closest(selector);
}

export function createMetreThumbs(deps: MetreThumbDeps): MetreThumbs {
  const isMetre = (): boolean => deps.doc.documentElement.getAttribute(MODE_ATTR) === MODE_VALUE;

  // 事件落在哪张输入框缩略图上；移除键、文件附件、别处一律不算。
  function thumbOf(target: EventTarget | null): MetreThumbHit | null {
    if (!isMetre()) {
      return null;
    }
    if (closestOf(target, REMOVE)) {
      return null;
    }
    const cell = closestOf(target, THUMB);
    if (!cell) {
      return null;
    }
    const img = cell.querySelector("img") as HTMLImageElement | null;
    if (!img) {
      return null;
    }
    const source = img.currentSrc || img.src || img.getAttribute("src") || "";
    if (!source) {
      return null;
    }
    return { cell, img, source };
  }

  function open(hit: MetreThumbHit): boolean {
    const viewer = deps.getViewer?.();
    if (!viewer || typeof viewer.open !== "function") {
      return false;
    }
    viewer.open(hit.source, VIEWER_ALT);
    return true;
  }

  // 把附件条里所有图片缩略图的 img 补成可 Tab 的按钮（已补过的跳过）。
  function arm(): void {
    if (!isMetre()) {
      return;
    }
    const images = deps.doc.querySelectorAll<HTMLImageElement>(`${THUMB} img`);
    for (const img of Array.from(images)) {
      if (img.dataset[MARK] === "1") {
        continue;
      }
      img.dataset[MARK] = "1";
      img.setAttribute("tabindex", "0");
      img.setAttribute("role", "button");
      img.setAttribute("aria-label", LABEL);
      img.setAttribute("title", LABEL);
    }
  }

  // 离开 Metre：补上的属性原样拿掉。
  function disarm(): void {
    const marked = deps.doc.querySelectorAll<HTMLImageElement>(`img[data-pk-metre-thumb="1"]`);
    for (const img of Array.from(marked)) {
      for (const attr of ATTRS) {
        img.removeAttribute(attr);
      }
      delete img.dataset[MARK];
    }
  }

  const onClick = (event: Event): void => {
    const mouse = event as MouseEvent;
    if (mouse.button !== 0 || mouse.metaKey || mouse.ctrlKey || mouse.shiftKey || mouse.altKey) {
      return;
    }
    const hit = thumbOf(event.target);
    if (!hit || !open(hit)) {
      return;
    }
    event.preventDefault();
    event.stopImmediatePropagation();
  };

  const onKeyDown = (event: Event): void => {
    const keyboard = event as KeyboardEvent;
    if (keyboard.key === "Tab") {
      // 焦点移动之前补上，刚贴进来的图也赶得上。
      arm();
      return;
    }
    if (keyboard.key !== "Enter" && keyboard.key !== " ") {
      return;
    }
    // keyCode 229 兼容尚未上报 isComposing 的输入法。
    // oxlint-disable-next-line unicorn/prefer-keyboard-event-key
    if (keyboard.defaultPrevented || keyboard.isComposing || keyboard.keyCode === 229) {
      return;
    }
    if (closestOf(event.target, TYPING)) {
      return;
    }
    const hit = thumbOf(event.target);
    if (!hit || !open(hit)) {
      return;
    }
    event.preventDefault();
    event.stopImmediatePropagation();
  };

  const onFocusIn = (): void => {
    arm();
  };

  const onPointerOver = (event: Event): void => {
    if (closestOf(event.target, PREVIEW)) {
      arm();
    }
  };

  const onModeChange = (): void => {
    if (isMetre()) {
      arm();
    } else {
      disarm();
    }
  };

  let attached = false;

  function attach(): void {
    if (attached) {
      return;
    }
    attached = true;
    deps.win.addEventListener("click", onClick, true);
    deps.win.addEventListener("keydown", onKeyDown, true);
    deps.win.addEventListener("focusin", onFocusIn, true);
    deps.win.addEventListener("pointerover", onPointerOver, true);
    deps.win.addEventListener("laolao:modechange", onModeChange, false);
  }

  function detach(): void {
    if (!attached) {
      return;
    }
    attached = false;
    deps.win.removeEventListener("click", onClick, true);
    deps.win.removeEventListener("keydown", onKeyDown, true);
    deps.win.removeEventListener("focusin", onFocusIn, true);
    deps.win.removeEventListener("pointerover", onPointerOver, true);
    deps.win.removeEventListener("laolao:modechange", onModeChange, false);
  }

  return Object.freeze({ thumbOf, open, arm, disarm, attach, detach });
}
