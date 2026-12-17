/* @vitest-environment jsdom */
import { html, render } from "lit";
import { afterEach, describe, expect, it } from "vitest";
import "../components/composer/metre-composer-bar.ts";
import type { MetreComposerBar } from "../components/composer/metre-composer-bar.ts";
import { classifyShortcutAction, type ShortcutKeyEvent } from "./shortcut-router.ts";
import {
  deepActiveElement,
  hasOpenModal,
  isEditorElement,
  isTypingElement,
  toShortcutKeyEvent,
} from "./keyboard-guard.ts";

function captureShortcutEvent(
  target: EventTarget,
  init: KeyboardEventInit,
  root: ParentNode | null = null,
): ShortcutKeyEvent | null {
  let captured: ShortcutKeyEvent | null = null;
  const listener = (event: KeyboardEvent): void => {
    captured = toShortcutKeyEvent(event, root);
  };
  window.addEventListener("keydown", listener, true);
  try {
    target.dispatchEvent(
      new KeyboardEvent("keydown", { bubbles: true, composed: true, cancelable: true, ...init }),
    );
  } finally {
    window.removeEventListener("keydown", listener, true);
  }
  return captured;
}

describe("keyboard-guard: typing / editor / modal detection", () => {
  afterEach(() => {
    document.body.innerHTML = "";
  });

  it("recognizes standard typing controls and ARIA text widgets", () => {
    const input = document.createElement("input");
    const textarea = document.createElement("textarea");
    const select = document.createElement("select");
    const editable = document.createElement("div");
    editable.setAttribute("contenteditable", "true");
    const nonEditable = document.createElement("div");
    nonEditable.setAttribute("contenteditable", "false");
    const combobox = document.createElement("div");
    combobox.setAttribute("role", "combobox");
    const textbox = document.createElement("div");
    textbox.setAttribute("role", "textbox");
    const listbox = document.createElement("div");
    listbox.setAttribute("role", "listbox");
    const plain = document.createElement("div");

    expect(isTypingElement(input)).toBe(true);
    expect(isTypingElement(textarea)).toBe(true);
    expect(isTypingElement(select)).toBe(true);
    expect(isTypingElement(editable)).toBe(true);
    expect(isTypingElement(nonEditable)).toBe(false);
    expect(isTypingElement(combobox)).toBe(true);
    expect(isTypingElement(textbox)).toBe(true);
    expect(isTypingElement(listbox)).toBe(true);
    expect(isTypingElement(plain)).toBe(false);
    expect(isTypingElement(null)).toBe(false);
  });

  it("recognizes embedded editors and metre-workbench-pane", () => {
    const monaco = document.createElement("div");
    monaco.className = "monaco-editor";
    const child = document.createElement("span");
    monaco.append(child);

    const cm = document.createElement("div");
    cm.className = "cm-editor";

    const workbenchAttr = document.createElement("div");
    workbenchAttr.setAttribute("data-workbench-editor", "");

    const workbenchPane = document.createElement("metre-workbench-pane");
    const plain = document.createElement("section");

    expect(isEditorElement(child)).toBe(true);
    expect(isEditorElement(cm)).toBe(true);
    expect(isEditorElement(workbenchAttr)).toBe(true);
    expect(isEditorElement(workbenchPane)).toBe(true);
    expect(isEditorElement(plain)).toBe(false);
  });

  it("suppresses bare '?' inside <metre-composer-bar>'s shadow textarea via composedPath", async () => {
    const container = document.createElement("div");
    document.body.append(container);
    render(html`<metre-composer-bar value=""></metre-composer-bar>`, container);
    const bar = container.querySelector("metre-composer-bar") as MetreComposerBar;
    await bar.updateComplete;
    const textarea = bar.shadowRoot!.querySelector<HTMLTextAreaElement>(".input")!;

    const shortcut = captureShortcutEvent(textarea, { key: "?" });
    expect(shortcut).not.toBeNull();
    expect(shortcut!.isTypingTarget).toBe(true);
    expect(classifyShortcutAction(shortcut!)).toBe("none");

    // Ctrl+/ still opens shortcuts help even while typing inside the composer.
    const slash = captureShortcutEvent(textarea, { key: "/", ctrlKey: true });
    expect(classifyShortcutAction(slash!)).toBe("shortcut-help");
  });

  it("falls back to deepActiveElement when a synthetic keydown is dispatched on window", async () => {
    const container = document.createElement("div");
    document.body.append(container);
    render(html`<metre-composer-bar value=""></metre-composer-bar>`, container);
    const bar = container.querySelector("metre-composer-bar") as MetreComposerBar;
    await bar.updateComplete;
    const textarea = bar.shadowRoot!.querySelector<HTMLTextAreaElement>(".input")!;
    textarea.focus();

    expect(deepActiveElement(document)).toBe(textarea);
    const shortcut = captureShortcutEvent(window, { key: "?" });
    expect(shortcut!.isTypingTarget).toBe(true);
    expect(classifyShortcutAction(shortcut!)).toBe("none");
  });

  it("suppresses bare '?' inside editor hosts and when a modal dialog is open", () => {
    const editor = document.createElement("div");
    editor.className = "monaco-editor";
    const editorInner = document.createElement("div");
    editor.append(editorInner);
    document.body.append(editor);

    const inEditor = captureShortcutEvent(editorInner, { key: "?" });
    expect(inEditor!.isEditorTarget).toBe(true);
    expect(classifyShortcutAction(inEditor!)).toBe("none");

    const host = document.createElement("div");
    const shadow = host.attachShadow({ mode: "open" });
    const modal = document.createElement("div");
    modal.setAttribute("aria-modal", "true");
    shadow.append(modal);
    document.body.append(host);

    expect(hasOpenModal(shadow, document)).toBe(true);
    const overModal = captureShortcutEvent(document.body, { key: "?" }, shadow);
    expect(overModal!.isModalOpen).toBe(true);
    expect(classifyShortcutAction(overModal!)).toBe("none");
  });

  it("allows bare '?' on non-typing, non-editor, non-modal elements", () => {
    const stage = document.createElement("main");
    document.body.append(stage);

    const shortcut = captureShortcutEvent(stage, { key: "?" });
    expect(shortcut!.isTypingTarget).toBe(false);
    expect(shortcut!.isEditorTarget).toBe(false);
    expect(shortcut!.isModalOpen).toBe(false);
    expect(classifyShortcutAction(shortcut!)).toBe("shortcut-help");
  });
});

describe("shortcut help around closed native dialogs", () => {
  afterEach(() => {
    document.body.innerHTML = "";
  });

  it("allows help after close even if aria-modal stays on the dialog", () => {
    const dialog = document.createElement("dialog");
    dialog.setAttribute("aria-modal", "true");
    document.body.append(dialog);
    dialog.open = true;
    expect(classifyShortcutAction(captureShortcutEvent(document.body, { key: "?" })!)).toBe("none");
    dialog.open = false;
    expect(classifyShortcutAction(captureShortcutEvent(document.body, { key: "?" })!)).toBe("shortcut-help");
  });

  it("ignores modal content in the shadow tree of a closed dialog's descendant", () => {
    const dialog = document.createElement("dialog");
    const host = document.createElement("div");
    const modal = document.createElement("div");
    modal.setAttribute("aria-modal", "true");
    host.attachShadow({ mode: "open" }).append(modal);
    dialog.append(host);
    document.body.append(dialog);
    expect(hasOpenModal()).toBe(false);
    expect(hasOpenModal(host.shadowRoot)).toBe(false);
    dialog.open = true;
    expect(hasOpenModal()).toBe(true);
  });
});
