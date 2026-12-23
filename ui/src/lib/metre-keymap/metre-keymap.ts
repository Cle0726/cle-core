/**
 * metre-keymap —— T3 #26（L38）：Metre 里的快捷键一览和实际按键对上，只在 Metre 生效。
 *
 * 1. 单按 ? 打开 / 收起快捷键一览。焦点在输入框、编辑器里，或者开着模态弹层时不拦，
 *    ? 照常是一个字。挂在 window 捕获阶段并 preventDefault，抢在原生「打字就聚焦
 *    输入框」逻辑之前处理。
 * 2. Windows / Linux 上 Ctrl+B 显示 / 隐藏侧栏：调同一个原生 toggleNavigationSurface()。
 * 3. 一览的内容交给 groups() 整理；不在 Metre 时原样返回同一个数组。
 *
 * 迁自 metre-keymap.js（IIFE，挂在 window.Pinkie.metreKeymap）。本模块改为显式依赖
 * 注入：window / document / navigator / localStorage / PinkieArtifacts.openShortcuts
 * 全部通过 deps 传入，模块加载零副作用——不挂全局命名空间，调用方必须显式调用
 * attach() 才会挂上监听器，detach() 摘掉。
 */

export const SEND_KEY = "pinkie.metre.prefs.sendKey";

// 和原生「打字就聚焦输入框」排除的那一组一致：这些地方 ? 是要打出来的字。
export const TYPING =
  'input, textarea, select, [contenteditable]:not([contenteditable="false"]), [role="combobox"], [role="listbox"], [role="textbox"]';
export const EDITOR =
  ".monaco-editor, .monaco-diff-editor, .cm-editor, .pk-wb, .pk-wb-host, .pk-wb-quick, [data-workbench-editor]";
// Closed sheets keep their ARIA dialog mounted. A native top-layer modal still owns the keys.
const MODAL_CANDIDATE = 'dialog[open], [aria-modal="true"]';
const CLOSED = ":is([hidden], dialog:not([open]))";
export const MODAL = `dialog:modal, :is(${MODAL_CANDIDATE}):not(${CLOSED}, ${CLOSED} *)`;

export const MAC_PLATFORM_PATTERN = /Mac|iPhone|iPad/i;

export interface MetreKeymapNavigator {
  platform?: string;
}

export interface MetreKeymapStorage {
  getItem(key: string): string | null;
}

export interface MetreKeymapDeps {
  doc: Document;
  win: Window;
  navigator?: MetreKeymapNavigator;
  storage?: MetreKeymapStorage;
  openShortcuts?: () => void;
}

export type ShortcutRow = [label: string, keys: string];
export type ShortcutGroup = [title: string, rows: ShortcutRow[]];

export interface MetreKeymapApi {
  question: (event: KeyboardEvent) => boolean;
  sidebar: (event: KeyboardEvent) => boolean;
  groups: (list: ShortcutGroup[]) => ShortcutGroup[];
  attach: () => void;
  detach: () => void;
}

function inside(target: EventTarget | null, selector: string): boolean {
  return Boolean(
    target &&
    typeof (target as Partial<Element>).closest === "function" &&
    (target as Element).closest(selector),
  );
}

// Shadow DOM retargets a keyboard event to the custom element host. Keep
// keystrokes inside nested typing fields/workbench editors with their owner.
function withinEvent(event: KeyboardEvent, selector: string): boolean {
  return (
    inside(event.target, selector) ||
    Boolean(event.composedPath?.().some((node) => inside(node, selector)))
  );
}

/**
 * Explicit-DI factory for the legacy `ns.metreKeymap` IIFE. Module load has no
 * side effects; callers must call `attach()` to wire up listeners.
 */
export function createMetreKeymap(deps: MetreKeymapDeps): MetreKeymapApi {
  const { doc, win } = deps;
  const root = doc.documentElement;
  const isMetre = (): boolean => root.getAttribute("data-laolao-mode") === "metre";
  const isMac = MAC_PLATFORM_PATTERN.test(deps.navigator?.platform ?? "");
  const k = (mac: string, windows: string): string => (isMac ? mac : windows);
  const sendKey = (): "modifier-enter" | "enter" => {
    try {
      return deps.storage?.getItem(SEND_KEY) === "modifier-enter" ? "modifier-enter" : "enter";
    } catch {
      return "enter";
    }
  };

  function question(event: KeyboardEvent): boolean {
    if (
      !isMetre() ||
      event.defaultPrevented ||
      event.isComposing ||
      event.keyCode === 229 ||
      event.repeat
    ) {
      return false;
    }
    if (event.key !== "?" || event.ctrlKey || event.metaKey || event.altKey) {
      return false;
    }
    if (
      withinEvent(event, TYPING) ||
      withinEvent(event, EDITOR) ||
      doc.querySelector(MODAL) ||
      // A shared dialog may live in a shadow root with its focused controls slotted in.
      event
        .composedPath?.()
        .some((node) => node instanceof Element && node.matches(MODAL_CANDIDATE))
    ) {
      return false;
    }
    const open = deps.openShortcuts;
    if (typeof open !== "function") {
      return false;
    }
    event.preventDefault();
    void open();
    return true;
  }

  function sidebar(event: KeyboardEvent): boolean {
    if (isMac || !isMetre() || event.defaultPrevented || event.repeat) {
      return false;
    }
    if (
      !event.ctrlKey ||
      event.metaKey ||
      event.altKey ||
      event.shiftKey ||
      String(event.key || "").toLowerCase() !== "b"
    ) {
      return false;
    }
    if (withinEvent(event, EDITOR)) {
      return false;
    }
    const shell = doc.querySelector("openclaw-app-shell") as
      | (Element & { toggleNavigationSurface?: () => void })
      | null;
    if (typeof shell?.toggleNavigationSurface !== "function") {
      return false;
    }
    event.preventDefault();
    shell.toggleNavigationSurface();
    return true;
  }

  function groups(list: ShortcutGroup[]): ShortcutGroup[] {
    if (!isMetre() || !Array.isArray(list)) {
      return list;
    }
    const swap: Record<string, string> =
      sendKey() === "modifier-enter"
        ? { 发送: k("⌘Enter", "Ctrl+Enter"), 换行: k("Enter · ⇧Enter", "Enter · Shift+Enter") }
        : {};
    const extra: Record<string, ShortcutRow[]> = {
      会话: [
        ["打开侧栏第 1–9 个会话", k("⌘1 … ⌘9", "Ctrl+1 … Ctrl+9")],
        ["下一个 / 上一个会话", k("⌃Tab / ⌃⇧Tab", "Ctrl+Tab / Ctrl+Shift+Tab")],
      ],
      输入框: [
        ["停止正在回答的这一轮", "Esc"],
        ["清空输入框", "Esc 连按两下"],
      ],
    };
    const key = (title: string, label: string, keys: string): string => {
      if (title === "输入框" && Object.hasOwn(swap, label)) {
        return swap[label];
      }
      if (title === "全局" && label === "快捷键一览") {
        return keys + " · ?";
      }
      return keys;
    };
    return list.map(([title, rows]) => [
      title,
      [
        ...rows.map(([label, keys]): ShortcutRow => [label, key(title, label, keys)]),
        ...(extra[title] || []),
      ],
    ]);
  }

  let attached = false;

  function attach(): void {
    if (attached) {
      return;
    }
    attached = true;
    win.addEventListener("keydown", question as unknown as EventListener, true);
    doc.addEventListener("keydown", sidebar as unknown as EventListener, false);
  }

  function detach(): void {
    if (!attached) {
      return;
    }
    attached = false;
    win.removeEventListener("keydown", question as unknown as EventListener, true);
    doc.removeEventListener("keydown", sidebar as unknown as EventListener, false);
  }

  return { question, sidebar, groups, attach, detach };
}
