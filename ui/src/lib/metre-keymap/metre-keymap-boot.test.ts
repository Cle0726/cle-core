/* @vitest-environment jsdom */

// K6 metre-keymap boot: wiring + publishing contract replacing laolao-metre-keymap.js.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installMetreKeymap, type PublishedMetreKeymap } from "./metre-keymap-boot.ts";
import type { MetreKeymapApi, ShortcutGroup } from "./metre-keymap.ts";

let installed: MetreKeymapApi | null = null;

function makeTarget(extra: Record<string, unknown> = {}) {
  const store = new Map<string, string>();
  const target: Record<string, unknown> = {
    document,
    navigator: { platform: "Win32" },
    localStorage: { getItem: (key: string) => store.get(key) ?? null },
    addEventListener: window.addEventListener.bind(window),
    removeEventListener: window.removeEventListener.bind(window),
    ...extra,
  };
  return { target, store };
}

function install(target: Record<string, unknown>): MetreKeymapApi | null {
  installed = installMetreKeymap(target as never);
  return installed;
}

function press(init: KeyboardEventInit, on: EventTarget = document.body): KeyboardEvent {
  const event = new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init });
  on.dispatchEvent(event);
  return event;
}

beforeEach(() => {
  document.documentElement.setAttribute("data-laolao-mode", "metre");
  document.body.innerHTML = "";
});

afterEach(() => {
  installed?.detach();
  installed = null;
  document.documentElement.removeAttribute("data-laolao-mode");
  document.body.innerHTML = "";
});

describe("installMetreKeymap", () => {
  it("publishes a frozen {groups, question, sidebar} on Pinkie.metreKeymap", () => {
    const { target } = makeTarget();
    const api = install(target);
    expect(api).not.toBeNull();
    const published = (target.Pinkie as { metreKeymap: PublishedMetreKeymap }).metreKeymap;
    expect(Object.isFrozen(published)).toBe(true);
    expect(Object.keys(published).toSorted()).toEqual(["groups", "question", "sidebar"]);
    expect(published.groups).toBe(api?.groups);
  });

  it("keeps an existing Pinkie namespace object and adds to it", () => {
    const pinkie = { other: 1 };
    const { target } = makeTarget({ Pinkie: pinkie });
    install(target);
    expect(target.Pinkie).toBe(pinkie);
    expect(Object.hasOwn(pinkie, "metreKeymap")).toBe(true);
  });

  it("is inert when a legacy injection already owns Pinkie.metreKeymap", () => {
    const legacy = Object.freeze({ groups: (list: ShortcutGroup[]) => list });
    const openShortcuts = vi.fn();
    const { target } = makeTarget({
      Pinkie: { metreKeymap: legacy },
      PinkieArtifacts: { openShortcuts },
    });
    expect(install(target)).toBeNull();
    expect((target.Pinkie as { metreKeymap: unknown }).metreKeymap).toBe(legacy);
    press({ key: "?" });
    expect(openShortcuts).not.toHaveBeenCalled();
  });

  it("is inert without a document or with a non-object Pinkie", () => {
    expect(install({ ...makeTarget().target, document: undefined })).toBeNull();
    expect(install(makeTarget({ Pinkie: "x" }).target)).toBeNull();
  });

  it("? opens the overview through PinkieArtifacts.openShortcuts resolved at key time", () => {
    const { target } = makeTarget();
    install(target);
    // The artifacts injection may load after this boot.
    const openShortcuts = vi.fn();
    target.PinkieArtifacts = { openShortcuts };
    const event = press({ key: "?" });
    expect(openShortcuts).toHaveBeenCalledTimes(1);
    expect(event.defaultPrevented).toBe(true);
  });

  it("? ignores a closed settings sheet without overlooking another open modal", () => {
    const openShortcuts = vi.fn();
    install(makeTarget({ PinkieArtifacts: { openShortcuts } }).target);
    const sheet = document.createElement("section");
    sheet.innerHTML = '<div role="dialog" aria-modal="true"><button>Settings</button></div>';
    const other = document.createElement("dialog");
    other.setAttribute("aria-modal", "true");
    document.body.append(sheet, other);

    expect(press({ key: "?" }, sheet.querySelector("button")!).defaultPrevented).toBe(false);
    sheet.hidden = true;
    other.open = true;
    expect(press({ key: "?" }).defaultPrevented).toBe(false);
    other.open = false;
    expect(press({ key: "?" }).defaultPrevented).toBe(true);
    sheet.hidden = false;
    expect(press({ key: "?" }).defaultPrevented).toBe(false);
    expect(openShortcuts).toHaveBeenCalledTimes(1);
  });

  it("leaves ? with the focused modal across a shadow boundary", () => {
    const openShortcuts = vi.fn();
    install(makeTarget({ PinkieArtifacts: { openShortcuts } }).target);
    const host = document.createElement("section");
    const shadow = host.attachShadow({ mode: "open" });
    shadow.innerHTML = "<dialog open><slot></slot></dialog>";
    const button = document.createElement("button");
    host.append(button);
    document.body.append(host);
    button.focus();
    expect(press({ key: "?", composed: true }, button).defaultPrevented).toBe(false);
    expect(openShortcuts).not.toHaveBeenCalled();
  });

  it("? without an overview opener, outside Metre, or in an input is left alone", () => {
    const { target } = makeTarget();
    install(target);
    expect(press({ key: "?" }).defaultPrevented).toBe(false);

    const openShortcuts = vi.fn();
    target.PinkieArtifacts = { openShortcuts };
    const input = document.createElement("input");
    document.body.append(input);
    expect(press({ key: "?" }, input).defaultPrevented).toBe(false);

    document.documentElement.setAttribute("data-laolao-mode", "chat");
    expect(press({ key: "?" }).defaultPrevented).toBe(false);
    expect(openShortcuts).not.toHaveBeenCalled();
  });

  it("does not steal ? from a shadow input or Ctrl+B from a shadow workbench editor", () => {
    const openShortcuts = vi.fn();
    const shell = Object.assign(document.createElement("openclaw-app-shell"), {
      toggleNavigationSurface: vi.fn(),
    });
    const host = document.createElement("div");
    const shadow = host.attachShadow({ mode: "open" });
    const input = document.createElement("textarea");
    const editor = document.createElement("div");
    editor.className = "cm-editor";
    const inner = document.createElement("span");
    editor.append(inner);
    shadow.append(input, editor);
    document.body.append(shell, host);
    install(makeTarget({ PinkieArtifacts: { openShortcuts } }).target);
    expect(press({ key: "?", composed: true }, input).defaultPrevented).toBe(false);
    expect(press({ key: "b", ctrlKey: true, composed: true }, inner).defaultPrevented).toBe(false);
    expect(openShortcuts).not.toHaveBeenCalled();
    expect(shell.toggleNavigationSurface).not.toHaveBeenCalled();
    expect(press({ key: "?" }).defaultPrevented).toBe(true);
    expect(press({ key: "b", ctrlKey: true }).defaultPrevented).toBe(true);
    expect(openShortcuts).toHaveBeenCalledTimes(1);
    expect(shell.toggleNavigationSurface).toHaveBeenCalledTimes(1);
  });

  it("Ctrl+B toggles the native sidebar on Windows / Linux in Metre", () => {
    const shell = Object.assign(document.createElement("openclaw-app-shell"), {
      toggleNavigationSurface: vi.fn(),
    });
    document.body.append(shell);
    install(makeTarget().target);
    const event = press({ key: "b", ctrlKey: true });
    expect(shell.toggleNavigationSurface).toHaveBeenCalledTimes(1);
    expect(event.defaultPrevented).toBe(true);
  });

  it("Ctrl+B is left to the native ⌘B on macOS", () => {
    const shell = Object.assign(document.createElement("openclaw-app-shell"), {
      toggleNavigationSurface: vi.fn(),
    });
    document.body.append(shell);
    install(makeTarget({ navigator: { platform: "MacIntel" } }).target);
    expect(press({ key: "b", ctrlKey: true }).defaultPrevented).toBe(false);
    expect(shell.toggleNavigationSurface).not.toHaveBeenCalled();
  });

  it("published groups follow the send-key preference read from localStorage", () => {
    const { target, store } = makeTarget();
    install(target);
    const groups = (target.Pinkie as { metreKeymap: PublishedMetreKeymap }).metreKeymap.groups;
    const list: ShortcutGroup[] = [
      ["全局", [["快捷键一览", "Ctrl+/"]]],
      [
        "输入框",
        [
          ["发送", "Enter"],
          ["换行", "Shift+Enter"],
        ],
      ],
    ];
    expect(groups(list)).toEqual([
      ["全局", [["快捷键一览", "Ctrl+/ · ?"]]],
      [
        "输入框",
        [
          ["发送", "Enter"],
          ["换行", "Shift+Enter"],
          ["停止正在回答的这一轮", "Esc"],
          ["清空输入框", "Esc 连按两下"],
        ],
      ],
    ]);
    store.set("pinkie.metre.prefs.sendKey", "modifier-enter");
    expect(groups(list)[1][1].slice(0, 2)).toEqual([
      ["发送", "Ctrl+Enter"],
      ["换行", "Enter · Shift+Enter"],
    ]);
    document.documentElement.setAttribute("data-laolao-mode", "chat");
    expect(groups(list)).toBe(list);
  });
});
