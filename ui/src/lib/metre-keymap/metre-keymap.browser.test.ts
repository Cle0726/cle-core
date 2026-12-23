import { afterEach, expect, it, vi } from "vitest";
import { createMetreKeymap, SEND_KEY, type MetreKeymapApi } from "./metre-keymap.ts";

let api: MetreKeymapApi | null;
const nodes: Element[] = [];
afterEach(() => {
  api?.detach();
  api = null;
  for (const node of nodes.splice(0)) {
    node.remove();
  }
  document.documentElement.removeAttribute("data-laolao-mode");
});

it("only Metre's inert shortcut callbacks handle synthetic keys; native shadow controls retain ownership", () => {
  document.documentElement.setAttribute("data-laolao-mode", "metre");
  const openShortcuts = vi.fn(),
    toggle = vi.fn();
  const shell = Object.assign(document.createElement("openclaw-app-shell"), {
    toggleNavigationSurface: toggle,
  });
  const host = document.createElement("div"),
    shadow = host.attachShadow({ mode: "open" });
  const input = document.createElement("textarea"),
    editor = document.createElement("div");
  editor.className = "cm-editor";
  const child = document.createElement("span");
  editor.append(child);
  shadow.append(input, editor);
  document.body.append(shell, host);
  nodes.push(shell, host);
  const send = new Map([[SEND_KEY, "modifier-enter"]]);
  api = createMetreKeymap({
    doc: document,
    win: window,
    navigator: { platform: "Linux" },
    storage: { getItem: (key) => send.get(key) ?? null },
    openShortcuts,
  });
  api.attach();
  const dispatch = (on: EventTarget, init: KeyboardEventInit) => {
    const event = new KeyboardEvent("keydown", {
      bubbles: true,
      cancelable: true,
      composed: true,
      ...init,
    });
    on.dispatchEvent(event);
    return event.defaultPrevented;
  };
  expect(dispatch(input, { key: "?" })).toBe(false);
  expect(dispatch(child, { key: "b", ctrlKey: true })).toBe(false);
  expect(openShortcuts).not.toHaveBeenCalled();
  expect(toggle).not.toHaveBeenCalled();
  expect(dispatch(document.body, { key: "?" })).toBe(true);
  expect(dispatch(document.body, { key: "b", ctrlKey: true })).toBe(true);
  expect(openShortcuts).toHaveBeenCalledTimes(1);
  expect(toggle).toHaveBeenCalledTimes(1);
  expect(
    api.groups([
      [
        "输入框",
        [
          ["发送", "Enter"],
          ["换行", "Shift+Enter"],
        ],
      ],
    ]),
  ).toEqual([
    [
      "输入框",
      [
        ["发送", "Ctrl+Enter"],
        ["换行", "Enter · Shift+Enter"],
        ["停止正在回答的这一轮", "Esc"],
        ["清空输入框", "Esc 连按两下"],
      ],
    ],
  ]);
  document.documentElement.setAttribute("data-laolao-mode", "chat");
  expect(dispatch(document.body, { key: "?" })).toBe(false);
  expect(dispatch(document.body, { key: "b", ctrlKey: true })).toBe(false);
  expect(openShortcuts).toHaveBeenCalledTimes(1);
  expect(toggle).toHaveBeenCalledTimes(1);
});
