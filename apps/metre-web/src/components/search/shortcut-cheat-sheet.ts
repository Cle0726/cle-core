// Pure data: the "?" / Ctrl+/ shortcut cheat-sheet grouped listing, aligned
// with the 8-layer ShortcutRouter priority matrix (K8-3-FRONTEND-DESIGN.md
// section 4.B). No DOM, no gateway access, no third-party brand names.

export interface ShortcutEntry {
  readonly keys: readonly string[];
  readonly description: string;
}

export interface ShortcutGroup {
  readonly id: string;
  readonly title: string;
  readonly entries: readonly ShortcutEntry[];
}

/**
 * Static grouped shortcut listing shown by the cheat-sheet overlay. Pure
 * data with no DOM/platform branching — callers substitute the
 * platform-specific modifier glyph (⌘ vs Ctrl) when rendering.
 */
export const SHORTCUT_CHEAT_SHEET_GROUPS: readonly ShortcutGroup[] = [
  {
    id: "navigation",
    title: "导航",
    entries: [
      { keys: ["Ctrl/Cmd", "K"], description: "打开命令面板" },
      { keys: ["Ctrl/Cmd", "N"], description: "新建会话" },
      { keys: ["Ctrl/Cmd", "F"], description: "在会话中查找" },
      { keys: ["Ctrl/Cmd", "1..9"], description: "跳过隐藏行，切到第 N 个可见会话" },
      { keys: ["Ctrl", "Tab"], description: "切到下一个会话" },
      { keys: ["Ctrl", "Shift", "Tab"], description: "切到上一个会话" },
      { keys: ["Ctrl/Cmd", "B"], description: "切换主侧栏显示" },
    ],
  },
  {
    id: "composing",
    title: "输入与发送",
    entries: [
      { keys: ["Enter"], description: "按「发送键偏好」发送或换行（运行中入队）" },
      { keys: ["Ctrl/Cmd", "Enter"], description: "发送消息（运行中入队）" },
      { keys: ["Shift", "Enter"], description: "换行，不发送" },
      { keys: ["Esc"], description: "运行中停止本轮；空闲且有字时，500 毫秒内连按两次清空输入框" },
    ],
  },
  {
    id: "help",
    title: "帮助",
    entries: [
      { keys: ["?"], description: "非输入态下打开快捷键一览" },
      { keys: ["Ctrl/Cmd", "/"], description: "打开快捷键一览（输入时也可用）" },
    ],
  },
  {
    id: "dismiss",
    title: "关闭与取消",
    entries: [
      { keys: ["Esc"], description: "关闭当前最顶层浮层/弹窗，焦点归还触发锚点" },
    ],
  },
] as const;

/** Flattens the cheat-sheet groups into a single ordered list of entries. */
export function flattenShortcutEntries(
  groups: readonly ShortcutGroup[] = SHORTCUT_CHEAT_SHEET_GROUPS,
): readonly ShortcutEntry[] {
  const out: ShortcutEntry[] = [];
  for (const group of groups) {
    out.push(...group.entries);
  }
  return out;
}
