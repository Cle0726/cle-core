import { describe, expect, it, vi } from "vitest";
import {
  createMetreKeymap,
  EDITOR,
  MODAL,
  TYPING,
  type MetreKeymapDeps,
  type ShortcutGroup,
} from "./metre-keymap.ts";

type FakeElement = { closest: (sel: string) => unknown };

function fakeTarget(matches: string[] = []): FakeElement {
  return { closest: (sel: string) => (matches.includes(sel) ? {} : null) };
}

function fakeEvent(overrides: Partial<Record<string, unknown>> = {}) {
  return {
    key: "",
    ctrlKey: false,
    metaKey: false,
    altKey: false,
    shiftKey: false,
    repeat: false,
    isComposing: false,
    keyCode: 0,
    defaultPrevented: false,
    target: fakeTarget(),
    preventDefault: vi.fn(),
    ...overrides,
  } as unknown as KeyboardEvent;
}

interface FakeDocOptions {
  mode?: string | null;
  modalOpen?: boolean;
  shellToggle?: ReturnType<typeof vi.fn> | null;
  hasShell?: boolean;
}

function fakeDoc(options: FakeDocOptions = {}) {
  const { mode = "metre", modalOpen = false, shellToggle = vi.fn(), hasShell = true } = options;
  const shell = hasShell ? { toggleNavigationSurface: shellToggle ?? undefined } : null;
  const addEventListener = vi.fn();
  const removeEventListener = vi.fn();
  const querySelector = vi.fn((sel: string) => {
    if (sel === MODAL) {
      return modalOpen ? {} : null;
    }
    if (sel === "openclaw-app-shell") {
      return shell;
    }
    return null;
  });
  return {
    documentElement: { getAttribute: vi.fn(() => mode) },
    querySelector,
    addEventListener,
    removeEventListener,
  } as unknown as Document;
}

function fakeWin() {
  return {
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  } as unknown as Window;
}

interface RecordingTarget {
  addEventListener: ReturnType<typeof vi.fn>;
  removeEventListener: ReturnType<typeof vi.fn>;
  trigger: (type: string, capture: boolean, event: unknown) => void;
  has: (type: string, capture: boolean) => boolean;
}

function recordingTarget(): RecordingTarget {
  const listeners = new Map<string, EventListener>();
  const keyOf = (type: string, capture: boolean): string => `${type}:${capture}`;
  const addEventListener = vi.fn((type: string, listener: EventListener, capture?: boolean) => {
    listeners.set(keyOf(type, Boolean(capture)), listener);
  });
  const removeEventListener = vi.fn((type: string, _listener: EventListener, capture?: boolean) => {
    listeners.delete(keyOf(type, Boolean(capture)));
  });
  return {
    addEventListener,
    removeEventListener,
    trigger: (type, capture, event) => {
      const listener = listeners.get(keyOf(type, capture));
      listener?.(event as Event);
    },
    has: (type, capture) => listeners.has(keyOf(type, capture)),
  };
}

function makeDeps(overrides: Partial<MetreKeymapDeps> = {}): MetreKeymapDeps {
  return {
    doc: fakeDoc(),
    win: fakeWin(),
    navigator: { platform: "Win32" },
    storage: { getItem: vi.fn(() => null) },
    openShortcuts: vi.fn(),
    ...overrides,
  };
}

describe("Mac / 非 Mac 判定", () => {
  it("platform 含 Mac 时视为 Mac：sidebar() 的 Ctrl+B 不再触发", () => {
    const shellToggle = vi.fn();
    const api = createMetreKeymap(
      makeDeps({ navigator: { platform: "MacIntel" }, doc: fakeDoc({ shellToggle }) }),
    );
    const result = api.sidebar(fakeEvent({ ctrlKey: true, key: "b" }));
    expect(result).toBe(false);
    expect(shellToggle).not.toHaveBeenCalled();
  });

  it("platform 含 iPhone 时视为 Mac", () => {
    const shellToggle = vi.fn();
    const api = createMetreKeymap(
      makeDeps({ navigator: { platform: "iPhone" }, doc: fakeDoc({ shellToggle }) }),
    );
    expect(api.sidebar(fakeEvent({ ctrlKey: true, key: "b" }))).toBe(false);
  });

  it("platform 含 iPad 时视为 Mac", () => {
    const shellToggle = vi.fn();
    const api = createMetreKeymap(
      makeDeps({ navigator: { platform: "iPad" }, doc: fakeDoc({ shellToggle }) }),
    );
    expect(api.sidebar(fakeEvent({ ctrlKey: true, key: "b" }))).toBe(false);
  });

  it("navigator 未注入时回落为非 Mac：sidebar() 的 Ctrl+B 可以触发", () => {
    const shellToggle = vi.fn();
    const api = createMetreKeymap(
      makeDeps({ navigator: undefined, doc: fakeDoc({ shellToggle }) }),
    );
    expect(api.sidebar(fakeEvent({ ctrlKey: true, key: "b" }))).toBe(true);
    expect(shellToggle).toHaveBeenCalledTimes(1);
  });

  it("platform 为空串时视为非 Mac", () => {
    const shellToggle = vi.fn();
    const api = createMetreKeymap(
      makeDeps({ navigator: { platform: "" }, doc: fakeDoc({ shellToggle }) }),
    );
    expect(api.sidebar(fakeEvent({ ctrlKey: true, key: "b" }))).toBe(true);
  });
});

function baseGroupList(): ShortcutGroup[] {
  return [
    [
      "输入框",
      [
        ["发送", "Enter"],
        ["换行", "Shift+Enter"],
      ],
    ],
  ];
}

const ESC_ROWS: Array<[string, string]> = [
  ["停止正在回答的这一轮", "Esc"],
  ["清空输入框", "Esc 连按两下"],
];

describe("发送键读取（经 groups() 验证 swap 行为）", () => {
  it("localStorage 返回 'modifier-enter' 时，发送 / 换行行被替换为修饰键组合", () => {
    const api = createMetreKeymap(
      makeDeps({ storage: { getItem: vi.fn(() => "modifier-enter") } }),
    );
    const result = api.groups(baseGroupList());
    const row = result[0]?.[1];
    expect(row).toEqual([["发送", "Ctrl+Enter"], ["换行", "Enter · Shift+Enter"], ...ESC_ROWS]);
  });

  it("localStorage 返回其它值时按 'enter' 处理，不替换", () => {
    const api = createMetreKeymap(
      makeDeps({ storage: { getItem: vi.fn(() => "something-else") } }),
    );
    const result = api.groups(baseGroupList());
    expect(result[0]?.[1]).toEqual([["发送", "Enter"], ["换行", "Shift+Enter"], ...ESC_ROWS]);
  });

  it("localStorage.getItem 抛异常时回落为 'enter'，不向外抛出", () => {
    const api = createMetreKeymap(
      makeDeps({
        storage: {
          getItem: vi.fn(() => {
            throw new Error("boom");
          }),
        },
      }),
    );
    expect(() => api.groups(baseGroupList())).not.toThrow();
    expect(api.groups(baseGroupList())[0]?.[1]).toEqual([
      ["发送", "Enter"],
      ["换行", "Shift+Enter"],
      ...ESC_ROWS,
    ]);
  });

  it("storage 未注入时回落为 'enter'", () => {
    const api = createMetreKeymap(makeDeps({ storage: undefined }));
    expect(api.groups(baseGroupList())[0]?.[1]).toEqual([
      ["发送", "Enter"],
      ["换行", "Shift+Enter"],
      ...ESC_ROWS,
    ]);
  });
});

describe("question()", () => {
  it("单按 ? 时调用 openShortcuts 并返回 true", () => {
    const openShortcuts = vi.fn();
    const api = createMetreKeymap(makeDeps({ openShortcuts }));
    const event = fakeEvent({ key: "?" });
    expect(api.question(event)).toBe(true);
    expect(openShortcuts).toHaveBeenCalledTimes(1);
  });

  it("捕获阶段：命中时调用 preventDefault", () => {
    const api = createMetreKeymap(makeDeps());
    const event = fakeEvent({ key: "?" });
    api.question(event);
    expect(event.preventDefault).toHaveBeenCalledTimes(1);
  });

  it("焦点在输入框（TYPING 选择器命中）时不拦", () => {
    const openShortcuts = vi.fn();
    const api = createMetreKeymap(makeDeps({ openShortcuts }));
    const event = fakeEvent({ key: "?", target: fakeTarget([TYPING]) });
    expect(api.question(event)).toBe(false);
    expect(openShortcuts).not.toHaveBeenCalled();
    expect(event.preventDefault).not.toHaveBeenCalled();
  });

  it("焦点在编辑器（EDITOR 选择器命中）时不拦", () => {
    const openShortcuts = vi.fn();
    const api = createMetreKeymap(makeDeps({ openShortcuts }));
    const event = fakeEvent({ key: "?", target: fakeTarget([EDITOR]) });
    expect(api.question(event)).toBe(false);
    expect(openShortcuts).not.toHaveBeenCalled();
  });

  it("开着模态弹层（MODAL 命中）时不拦", () => {
    const openShortcuts = vi.fn();
    const api = createMetreKeymap(makeDeps({ openShortcuts, doc: fakeDoc({ modalOpen: true }) }));
    const event = fakeEvent({ key: "?" });
    expect(api.question(event)).toBe(false);
    expect(openShortcuts).not.toHaveBeenCalled();
  });

  it("非 ? 键不动作", () => {
    const openShortcuts = vi.fn();
    const api = createMetreKeymap(makeDeps({ openShortcuts }));
    const event = fakeEvent({ key: "a" });
    expect(api.question(event)).toBe(false);
    expect(openShortcuts).not.toHaveBeenCalled();
  });

  it("openShortcuts 未注入时不抛，返回 false", () => {
    const api = createMetreKeymap(makeDeps({ openShortcuts: undefined }));
    const event = fakeEvent({ key: "?" });
    expect(() => api.question(event)).not.toThrow();
    expect(api.question(event)).toBe(false);
  });

  it("不在 Metre 模式时不拦", () => {
    const openShortcuts = vi.fn();
    const api = createMetreKeymap(makeDeps({ openShortcuts, doc: fakeDoc({ mode: "other" }) }));
    const event = fakeEvent({ key: "?" });
    expect(api.question(event)).toBe(false);
    expect(openShortcuts).not.toHaveBeenCalled();
  });

  it("isComposing 为 true 时不拦（IME 组字中）", () => {
    const openShortcuts = vi.fn();
    const api = createMetreKeymap(makeDeps({ openShortcuts }));
    const event = fakeEvent({ key: "?", isComposing: true });
    expect(api.question(event)).toBe(false);
  });

  it("带修饰键（ctrlKey/metaKey/altKey）时不拦", () => {
    const openShortcuts = vi.fn();
    const api = createMetreKeymap(makeDeps({ openShortcuts }));
    expect(api.question(fakeEvent({ key: "?", ctrlKey: true }))).toBe(false);
    expect(api.question(fakeEvent({ key: "?", metaKey: true }))).toBe(false);
    expect(api.question(fakeEvent({ key: "?", altKey: true }))).toBe(false);
    expect(openShortcuts).not.toHaveBeenCalled();
  });
});

describe("sidebar()", () => {
  it("非 Mac 且命中 Ctrl+B 时调用 toggleNavigationSurface 并 preventDefault", () => {
    const shellToggle = vi.fn();
    const api = createMetreKeymap(
      makeDeps({ navigator: { platform: "Win32" }, doc: fakeDoc({ shellToggle }) }),
    );
    const event = fakeEvent({ ctrlKey: true, key: "b" });
    expect(api.sidebar(event)).toBe(true);
    expect(shellToggle).toHaveBeenCalledTimes(1);
    expect(event.preventDefault).toHaveBeenCalledTimes(1);
  });

  it("key 大小写不敏感（'B' 同样命中）", () => {
    const shellToggle = vi.fn();
    const api = createMetreKeymap(makeDeps({ doc: fakeDoc({ shellToggle }) }));
    expect(api.sidebar(fakeEvent({ ctrlKey: true, key: "B" }))).toBe(true);
  });

  it("带 shiftKey/metaKey/altKey 时不命中", () => {
    const shellToggle = vi.fn();
    const api = createMetreKeymap(makeDeps({ doc: fakeDoc({ shellToggle }) }));
    expect(api.sidebar(fakeEvent({ ctrlKey: true, key: "b", shiftKey: true }))).toBe(false);
    expect(api.sidebar(fakeEvent({ ctrlKey: true, key: "b", metaKey: true }))).toBe(false);
    expect(api.sidebar(fakeEvent({ ctrlKey: true, key: "b", altKey: true }))).toBe(false);
    expect(shellToggle).not.toHaveBeenCalled();
  });

  it("焦点在编辑器（EDITOR 选择器命中）时不拦", () => {
    const shellToggle = vi.fn();
    const api = createMetreKeymap(makeDeps({ doc: fakeDoc({ shellToggle }) }));
    const event = fakeEvent({ ctrlKey: true, key: "b", target: fakeTarget([EDITOR]) });
    expect(api.sidebar(event)).toBe(false);
    expect(shellToggle).not.toHaveBeenCalled();
  });

  it("shell 没有 toggleNavigationSurface 时不拦，不抛", () => {
    const api = createMetreKeymap(makeDeps({ doc: fakeDoc({ hasShell: false }) }));
    const event = fakeEvent({ ctrlKey: true, key: "b" });
    expect(() => api.sidebar(event)).not.toThrow();
    expect(api.sidebar(event)).toBe(false);
  });

  it("不在 Metre 模式时不拦", () => {
    const shellToggle = vi.fn();
    const api = createMetreKeymap(makeDeps({ doc: fakeDoc({ mode: "other", shellToggle }) }));
    expect(api.sidebar(fakeEvent({ ctrlKey: true, key: "b" }))).toBe(false);
    expect(shellToggle).not.toHaveBeenCalled();
  });

  it("repeat 为 true 或 defaultPrevented 为 true 时不拦", () => {
    const shellToggle = vi.fn();
    const api = createMetreKeymap(makeDeps({ doc: fakeDoc({ shellToggle }) }));
    expect(api.sidebar(fakeEvent({ ctrlKey: true, key: "b", repeat: true }))).toBe(false);
    expect(api.sidebar(fakeEvent({ ctrlKey: true, key: "b", defaultPrevented: true }))).toBe(false);
    expect(shellToggle).not.toHaveBeenCalled();
  });
});

describe("groups()", () => {
  it("空数组时原样返回（map 后仍是空数组）", () => {
    const api = createMetreKeymap(makeDeps());
    expect(api.groups([])).toEqual([]);
  });

  it("非 Metre 模式时原样返回同一个数组（不处理）", () => {
    const api = createMetreKeymap(makeDeps({ doc: fakeDoc({ mode: "other" }) }));
    const list = baseGroupList();
    expect(api.groups(list)).toBe(list);
  });

  it("list 不是数组时原样返回", () => {
    const api = createMetreKeymap(makeDeps());
    const notArray = null as unknown as ShortcutGroup[];
    expect(api.groups(notArray)).toBe(notArray);
  });

  it("追加「会话」分组的额外行（Win 按键写法）", () => {
    const api = createMetreKeymap(makeDeps({ navigator: { platform: "Win32" } }));
    const result = api.groups([["会话", []]]);
    expect(result[0]?.[1]).toEqual([
      ["打开侧栏第 1–9 个会话", "Ctrl+1 … Ctrl+9"],
      ["下一个 / 上一个会话", "Ctrl+Tab / Ctrl+Shift+Tab"],
    ]);
  });

  it("Mac 上「会话」分组额外行使用 Mac 按键写法", () => {
    const api = createMetreKeymap(makeDeps({ navigator: { platform: "MacIntel" } }));
    const result = api.groups([["会话", []]]);
    expect(result[0]?.[1]).toEqual([
      ["打开侧栏第 1–9 个会话", "⌘1 … ⌘9"],
      ["下一个 / 上一个会话", "⌃Tab / ⌃⇧Tab"],
    ]);
  });

  it("追加「输入框」分组的 Esc 额外行", () => {
    const api = createMetreKeymap(makeDeps());
    const result = api.groups([["输入框", []]]);
    expect(result[0]?.[1]).toEqual([
      ["停止正在回答的这一轮", "Esc"],
      ["清空输入框", "Esc 连按两下"],
    ]);
  });

  it("「全局」分组里的「快捷键一览」行追加 ' · ?'", () => {
    const api = createMetreKeymap(makeDeps());
    const result = api.groups([["全局", [["快捷键一览", "Ctrl+/"]]]]);
    expect(result[0]?.[1]).toEqual([["快捷键一览", "Ctrl+/ · ?"]]);
  });

  it("不认识的分组标题不追加额外行，原有行原样返回", () => {
    const api = createMetreKeymap(makeDeps());
    const result = api.groups([["其它", [["某行", "X"]]]]);
    expect(result[0]?.[1]).toEqual([["某行", "X"]]);
  });
});

describe("attach() / detach()", () => {
  it("attach() 把 question 挂在 win 的捕获阶段（capture=true）", () => {
    const winTarget = recordingTarget();
    const api = createMetreKeymap(makeDeps({ win: winTarget as unknown as Window }));
    api.attach();
    expect(winTarget.addEventListener).toHaveBeenCalledWith("keydown", expect.any(Function), true);
  });

  it("attach() 把 sidebar 挂在 doc 的冒泡阶段（capture=false）", () => {
    const docTarget = recordingTarget();
    const doc = { ...fakeDoc(), ...docTarget } as unknown as Document;
    const api = createMetreKeymap(makeDeps({ doc }));
    api.attach();
    expect(docTarget.addEventListener).toHaveBeenCalledWith("keydown", expect.any(Function), false);
  });

  it("attach() 后触发 win 的 keydown 能调用到 question", () => {
    const winTarget = recordingTarget();
    const openShortcuts = vi.fn();
    const api = createMetreKeymap(makeDeps({ win: winTarget as unknown as Window, openShortcuts }));
    api.attach();
    winTarget.trigger("keydown", true, fakeEvent({ key: "?" }));
    expect(openShortcuts).toHaveBeenCalledTimes(1);
  });

  it("detach() 后再触发 keydown 不再调用 question", () => {
    const winTarget = recordingTarget();
    const openShortcuts = vi.fn();
    const api = createMetreKeymap(makeDeps({ win: winTarget as unknown as Window, openShortcuts }));
    api.attach();
    api.detach();
    expect(winTarget.has("keydown", true)).toBe(false);
  });

  it("重复 attach() 不重复挂监听器", () => {
    const winTarget = recordingTarget();
    const api = createMetreKeymap(makeDeps({ win: winTarget as unknown as Window }));
    api.attach();
    api.attach();
    expect(winTarget.addEventListener).toHaveBeenCalledTimes(1);
  });

  it("未 attach() 时调用 detach() 不抛且不调用 removeEventListener", () => {
    const winTarget = recordingTarget();
    const api = createMetreKeymap(makeDeps({ win: winTarget as unknown as Window }));
    expect(() => api.detach()).not.toThrow();
    expect(winTarget.removeEventListener).not.toHaveBeenCalled();
  });
});
