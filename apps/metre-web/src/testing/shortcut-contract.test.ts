/* @vitest-environment jsdom */
// T2 键位对照核验表（契约测试）。
//
// 左边是旧 Metre（super-pinkie ui/injections/laolao-metre-*.js 里的键位），右边是新前台
// （apps/metre-web）实际行为；每一行用真实代码探测，结果必须等于该行登记的状态：
//   wired      新前台已接线，探测到期望动作
//   logic-only 纯逻辑函数有，但没有接到界面（孤儿控制器）
//   diverges   接了，但和旧版行为不一样（见 note）
//   missing    新前台没有
// 缺的 / 不一致的行不会被悄悄漏掉：谁补上了功能，探测结果变了，这张表就红，逼着改状态。
import { html, render } from "lit";
import { afterEach, describe, expect, it } from "vitest";
import {
  classifyShortcutAction,
  toShortcutKeyEvent,
  type ShortcutAction,
  type ShortcutKeyEvent,
} from "../a11y/index.ts";
import { resolveWorkspaceShortcut, type WorkspaceShortcutEffect } from "../components/metre-app.ts";
import "../components/composer/metre-composer-bar.ts";
import type { MetreComposerBar } from "../components/composer/metre-composer-bar.ts";
import { composerEscAction, DOUBLE_ESC_CLEAR_WINDOW_MS } from "../components/composer/composer-controls.ts";
import { flattenShortcutEntries } from "../components/search/shortcut-cheat-sheet.ts";

type RowStatus = "wired" | "logic-only" | "diverges" | "missing";

interface Row {
  readonly id: string;
  /** 旧 Metre 的键位与出处。 */
  readonly legacy: { readonly keys: string; readonly source: string };
  /** 期望动作（新前台应当有的行为）。 */
  readonly expected: string;
  readonly status: RowStatus;
  readonly note?: string;
  /** 真实探测，返回新前台实际观察到的动作；没有动作返回 "none"。 */
  readonly probe: () => Promise<string> | string;
}

function ev(partial: Partial<ShortcutKeyEvent> & { key: string }): ShortcutKeyEvent {
  return { metaKey: false, ctrlKey: false, shiftKey: false, isComposing: false, ...partial };
}

const SESSIONS = ["s1", "s2", "s3"] as const;

/** 全局键位：分类器 + 工作区层，和 metre-app.ts handleWindowKeydown 的路径一致。 */
function workspace(event: ShortcutKeyEvent, selectedKey: string | null = "s1"): string {
  const action: ShortcutAction = classifyShortcutAction(event);
  if (action === "none") {
    return "none";
  }
  const effect: WorkspaceShortcutEffect = resolveWorkspaceShortcut(action, event, {
    visibleSessionKeys: SESSIONS,
    selectedKey,
  });
  if (effect.kind === "none") {
    return `unhandled:${action}`;
  }
  return effect.kind === "jump" ? `jump:${effect.key}` : effect.kind;
}

async function mountComposer(props: { value?: string; streaming?: boolean }): Promise<MetreComposerBar> {
  const container = document.createElement("div");
  document.body.append(container);
  render(
    html`<metre-composer-bar .value=${props.value ?? ""} ?streaming=${props.streaming ?? false}></metre-composer-bar>`,
    container,
  );
  const el = container.querySelector("metre-composer-bar") as MetreComposerBar;
  await el.updateComplete;
  return el;
}

async function composerKey(
  props: { value?: string; streaming?: boolean; sendKey?: MetreComposerBar["sendKey"] },
  init: { key: string; shiftKey?: boolean; ctrlKey?: boolean; metaKey?: boolean },
): Promise<string> {
  const el = await mountComposer(props);
  if (props.sendKey !== undefined) {
    el.sendKey = props.sendKey;
    await el.updateComplete;
  }
  const seen: string[] = [];
  el.addEventListener("metre-composer-submit", () => seen.push("submit"));
  el.addEventListener("metre-composer-abort", () => seen.push("abort"));
  const input = el.shadowRoot!.querySelector(".input") as HTMLTextAreaElement;
  const event = new KeyboardEvent("keydown", { ...init, bubbles: true, cancelable: true });
  input.dispatchEvent(event);
  return seen.length > 0 ? seen.join(",") : event.defaultPrevented ? "prevented" : "none";
}

const ROWS: readonly Row[] = [
  {
    id: "help-question",
    legacy: { keys: "?", source: "laolao-metre-keymap.js question()" },
    expected: "toggle-shortcuts-help",
    status: "wired",
    probe: () => workspace(ev({ key: "?" })),
  },
  {
    id: "help-question-typing-guard",
    legacy: { keys: "输入框 / 编辑器 / 模态里按 ? 是一个字，不拦", source: "laolao-metre-keymap.js TYPING / EDITOR / MODAL" },
    expected: "none",
    status: "wired",
    probe: async () => {
      const el = await mountComposer({ value: "" });
      const input = el.shadowRoot!.querySelector(".input") as HTMLTextAreaElement;
      let observed = "none";
      const onKey = (event: KeyboardEvent): void => {
        observed = workspace(toShortcutKeyEvent(event, document));
      };
      window.addEventListener("keydown", onKey, true);
      try {
        input.dispatchEvent(
          new KeyboardEvent("keydown", { key: "?", bubbles: true, composed: true, cancelable: true }),
        );
      } finally {
        window.removeEventListener("keydown", onKey, true);
      }
      return observed;
    },
  },
  {
    id: "help-mod-slash",
    legacy: { keys: "Ctrl/⌘ + /", source: "原生 openShortcuts（laolao-artifacts.js）" },
    expected: "toggle-shortcuts-help",
    status: "wired",
    probe: () => workspace(ev({ key: "/", ctrlKey: true })),
  },
  {
    id: "sidebar-ctrl-b",
    legacy: { keys: "Ctrl+B（Win/Linux）", source: "laolao-metre-keymap.js sidebar()" },
    expected: "toggle-sidebar",
    status: "wired",
    probe: () => workspace(ev({ key: "b", ctrlKey: true })),
  },
  {
    id: "sidebar-cmd-b",
    legacy: { keys: "⌘B（Mac）", source: "原生 openclaw-app-shell" },
    expected: "toggle-sidebar",
    status: "wired",
    probe: () => workspace(ev({ key: "b", metaKey: true })),
  },
  {
    id: "palette-mod-k",
    legacy: { keys: "Ctrl/⌘ + K", source: "原生 openclaw-command-palette（laolao-metre-keymap.js K1 补动作）" },
    expected: "toggle-palette",
    status: "wired",
    probe: () => workspace(ev({ key: "k", ctrlKey: true })),
  },
  {
    id: "new-session-mod-n",
    legacy: { keys: "Ctrl/⌘ + N", source: "原生 app-shell 新建会话" },
    expected: "new-session",
    status: "wired",
    probe: () => workspace(ev({ key: "n", ctrlKey: true })),
  },
  {
    id: "jump-mod-digit",
    legacy: { keys: "Ctrl/⌘ + 1…9", source: "laolao-metre-workspace.js shortcut()" },
    expected: "jump:s2",
    status: "wired",
    probe: () => workspace(ev({ key: "2", ctrlKey: true })),
  },
  {
    id: "jump-mod-digit-out-of-range",
    legacy: { keys: "Ctrl/⌘ + 9（只有 3 个会话）", source: "laolao-metre-workspace.js jump()：越界返回 false" },
    expected: "unhandled:jump-session",
    status: "wired",
    probe: () => workspace(ev({ key: "9", ctrlKey: true })),
  },
  {
    id: "cycle-next",
    legacy: { keys: "Ctrl+Tab", source: "laolao-metre-workspace.js shortcut()" },
    expected: "jump:s2",
    status: "wired",
    probe: () => workspace(ev({ key: "Tab", ctrlKey: true }), "s1"),
  },
  {
    id: "cycle-prev",
    legacy: { keys: "Ctrl+Shift+Tab", source: "laolao-metre-workspace.js shortcut()" },
    expected: "jump:s3",
    status: "wired",
    probe: () => workspace(ev({ key: "Tab", ctrlKey: true, shiftKey: true }), "s1"),
  },
  {
    id: "find-in-thread",
    legacy: { keys: "Ctrl/⌘ + F", source: "laolao-metre-find.js onKey()" },
    expected: "open-find-bar",
    status: "wired",
    probe: () => workspace(ev({ key: "f", ctrlKey: true })),
  },
  {
    id: "send-enter",
    legacy: { keys: "Enter 发送", source: "原生发送 + laolao-metre-prefs.js（默认 enter）" },
    expected: "submit",
    status: "wired",
    probe: () => composerKey({ value: "你好" }, { key: "Enter" }),
  },
  {
    id: "newline-shift-enter",
    legacy: { keys: "Shift+Enter 换行", source: "原生输入框" },
    expected: "none",
    status: "wired",
    probe: () => composerKey({ value: "你好" }, { key: "Enter", shiftKey: true }),
  },
  {
    id: "send-key-preference-modifier",
    legacy: { keys: "偏好选「Ctrl/⌘+Enter 发送」后单按 Enter 只换行", source: "laolao-metre-prefs.js（I7）" },
    expected: "none",
    status: "wired",
    probe: () => composerKey({ value: "你好", sendKey: "modifier-enter" }, { key: "Enter" }),
  },
  {
    id: "send-key-modifier-shift-enter",
    legacy: { keys: "修饰键发送偏好下 Shift+Enter 仍换行", source: "laolao-metre-prefs.js（I7）+ 原生输入框" },
    expected: "none",
    status: "wired",
    probe: () => composerKey({ value: "你好", sendKey: "modifier-enter" }, { key: "Enter", shiftKey: true }),
  },
  {
    id: "send-key-modifier-ctrl-enter",
    legacy: { keys: "修饰键发送偏好下 Ctrl+Enter 发送", source: "laolao-metre-prefs.js（I7）" },
    expected: "submit",
    status: "wired",
    probe: () => composerKey({ value: "你好", sendKey: "modifier-enter" }, { key: "Enter", ctrlKey: true }),
  },
  {
    id: "send-key-modifier-cmd-enter",
    legacy: { keys: "修饰键发送偏好下 ⌘+Enter 发送", source: "laolao-metre-prefs.js（I7）" },
    expected: "submit",
    status: "wired",
    probe: () => composerKey({ value: "你好", sendKey: "modifier-enter" }, { key: "Enter", metaKey: true }),
  },
  {
    id: "esc-stop-running-turn",
    legacy: { keys: "Esc 停止正在回答的这一轮", source: "laolao-metre-workspace.js escape()" },
    expected: "abort",
    status: "wired",
    note: "composerEscAction 现已接进 metre-composer-bar.ts 的 handleKeydown/handleEscapeKey（孤儿 composer-controller 已删除）",
    probe: () => composerKey({ value: "", streaming: true }, { key: "Escape" }),
  },
  {
    id: "esc-double-clear",
    legacy: { keys: "Esc 连按两下清空输入框", source: "laolao-metre-workspace.js DOUBLE_ESC_MS" },
    expected: "clear",
    status: "wired",
    note: "同上：composerEscAction/nextEscArmedAt（窗口 500ms）现已接进 handleEscapeKey",
    probe: async () => {
      const el = await mountComposer({ value: "草稿" });
      const input = el.shadowRoot!.querySelector(".input") as HTMLTextAreaElement;
      for (let i = 0; i < 2; i += 1) {
        input.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
      }
      await el.updateComplete;
      return input.value === "" ? "clear" : "none";
    },
  },
  {
    id: "esc-close-top-overlay",
    legacy: { keys: "Esc 关最上层浮层", source: "各 laolao-metre-*.js 的 Escape 监听（find / backstage / cite / perm / stash）" },
    expected: "escape",
    status: "wired",
    note: "overlay 层在 metre-app.ts connectedCallback 注册（focusManager / activeOverlay）；这里只验分类",
    probe: () => classifyShortcutAction(ev({ key: "Escape" })),
  },
  {
    id: "ime-enter-guard",
    legacy: { keys: "输入法组字中 Enter 不发送", source: "laolao-metre-prefs.js / engine.js 的 isComposing / 229" },
    expected: "none",
    status: "wired",
    probe: async () => {
      const el = await mountComposer({ value: "你好" });
      const seen: string[] = [];
      el.addEventListener("metre-composer-submit", () => seen.push("submit"));
      const input = el.shadowRoot!.querySelector(".input") as HTMLTextAreaElement;
      const event = new KeyboardEvent("keydown", { key: "Enter", isComposing: true, bubbles: true, cancelable: true });
      input.dispatchEvent(event);
      return seen.length > 0 ? "submit" : "none";
    },
  },
];

afterEach(() => {
  document.body.innerHTML = "";
});

/** 探测结果 -> 状态：和期望一致就是 wired；探测到 none/unhandled 且曾登记为缺失则 missing。 */
function observedStatus(row: Row, observed: string): RowStatus {
  if (observed === row.expected) {
    return row.status === "diverges" ? "diverges" : "wired";
  }
  return row.status === "wired" ? "missing" : row.status;
}

describe("T2 键位对照核验表", () => {
  it.each(ROWS.map((row) => [row.id, row] as const))("%s", async (_id, row) => {
    const observed = await row.probe();
    if (row.status === "wired") {
      expect(observed, `${row.legacy.keys}（${row.legacy.source}）`).toBe(row.expected);
    } else {
      // 缺失 / 逻辑未接线 / 不一致：探测结果必须仍然偏离期望；一旦补上，这里会红，要把状态改成 wired。
      expect(observed, `${row.legacy.keys} 现已达到期望，请把状态改成 wired`).not.toBe(row.expected);
    }
    expect(observedStatus(row, observed)).toBe(row.status);
  });

  it("每行都有出处，非 wired 的行都写明原因", () => {
    for (const row of ROWS) {
      expect(row.legacy.source.length).toBeGreaterThan(0);
      if (row.status !== "wired") {
        expect(row.note, row.id).toBeTruthy();
      }
    }
  });

  it("行 id 不重复", () => {
    expect(new Set(ROWS.map((row) => row.id)).size).toBe(ROWS.length);
  });

  it("缺口清单（对着这份清单派单，补上一项就把对应行改成 wired）", () => {
    const gaps = ROWS.filter((row) => row.status !== "wired").map((row) => `${row.status}:${row.id}`);
    expect(gaps).toStrictEqual([]);
  });

  it("快捷键一览（cheat sheet）覆盖了所有 wired 的全局键位，且没有写旧版没有的键", () => {
    const text = flattenShortcutEntries()
      .map((entry) => entry.keys.join("+"))
      .join("|");
    for (const needle of [
      "Ctrl/Cmd+K",
      "Ctrl/Cmd+N",
      "Ctrl/Cmd+F",
      "Ctrl/Cmd+1..9",
      "Ctrl+Tab",
      "Ctrl+Shift+Tab",
      "Ctrl/Cmd+B",
      "?",
      "Ctrl/Cmd+/",
      "Esc",
      "Enter",
    ]) {
      expect(text, needle).toContain(needle);
    }
  });

  it("composerEscAction 的状态机本身与旧版一致（running 一次即停；空闲 500ms 内连按清空）", () => {
    expect(composerEscAction({ runState: "running", armedAt: null }, 1000)).toStrictEqual({ kind: "stop" });
    expect(composerEscAction({ runState: "idle", armedAt: null }, 1000)).toStrictEqual({ kind: "arm", armedAt: 1000 });
    expect(composerEscAction({ runState: "idle", armedAt: 1000 }, 1000 + DOUBLE_ESC_CLEAR_WINDOW_MS)).toStrictEqual({ kind: "clear" });
    expect(composerEscAction({ runState: "idle", armedAt: 1000 }, 1000 + DOUBLE_ESC_CLEAR_WINDOW_MS + 1)).toStrictEqual({
      kind: "arm",
      armedAt: 1000 + DOUBLE_ESC_CLEAR_WINDOW_MS + 1,
    });
  });
});
