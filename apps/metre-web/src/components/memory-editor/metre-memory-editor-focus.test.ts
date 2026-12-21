// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import "../metre-app.js";
import { bindMemoryEditorLive } from "../../controllers/memory-editor-wire.js";
import type { MemoryItem } from "./memory-editor-state.js";
import { memoryEditTriggerSelector } from "./metre-memory-editor.js";
import type { MetreMemoryEditor } from "./metre-memory-editor.js";

const item: MemoryItem = {
  id: "fixture-memory",
  category: "general",
  categoryName: "General",
  text: "Original",
  pinned: false,
  updatedAt: 1,
};

afterEach(() => document.body.replaceChildren());

function mount(): MetreMemoryEditor {
  const editor = document.createElement("metre-memory-editor");
  editor.items = [item];
  document.body.append(editor);
  return editor;
}

async function beginEdit(editor: MetreMemoryEditor): Promise<HTMLInputElement> {
  await editor.updateComplete;
  editor.shadowRoot!.querySelector<HTMLButtonElement>(memoryEditTriggerSelector(item.id))!.click();
  await editor.updateComplete;
  const input = editor.shadowRoot!.querySelector("input")!;
  input.focus();
  input.value = "New draft";
  input.dispatchEvent(new Event("input", { bubbles: true }));
  return input;
}

function enter(input: HTMLInputElement): void {
  input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
}

describe("memory editor submit focus", () => {
  it("keeps the original row and returns keyboard focus to its Edit button when saving is denied", async () => {
    const editor = mount();
    const request = vi.fn()
      .mockResolvedValueOnce({ ok: true, items: [item] })
      .mockRejectedValueOnce(new Error("Synthetic save rejection"));
    const wire = bindMemoryEditorLive({
      target: editor,
      rpc: { request },
      getConnectionState: () => "connected",
      initialSessionKey: "fixture-session",
      onChange: () => {
        editor.items = wire.getModelFields().memoryEditor.items;
      },
    });
    try {
      await wire.loadIfConnected();
      const input = await beginEdit(editor);
      expect(editor.shadowRoot!.activeElement).toBe(input);
      enter(input);
      await Promise.resolve();
      await editor.updateComplete;
      expect(request).toHaveBeenCalledTimes(2);
      expect(wire.getModelFields().memoryEditor.error).toBe("保存记忆失败");
      expect(editor.shadowRoot!.querySelector(".text")?.textContent).toBe(item.text);
      expect(editor.shadowRoot!.activeElement).toBe(
        editor.shadowRoot!.querySelector(memoryEditTriggerSelector(item.id)),
      );
    } finally {
      wire.dispose();
    }
  });

  it("does not steal focus from the host when it moves focus as part of submission", async () => {
    const editor = mount();
    const outside = document.createElement("button");
    document.body.append(outside);
    editor.addEventListener("memory-edit-committed", () => outside.focus());
    enter(await beginEdit(editor));
    await editor.updateComplete;
    expect(document.activeElement).toBe(outside);
  });
});

describe("opening a row from the project-memory dialog", () => {
  async function openDialog() {
    const sk = "synthetic:memory-edit";
    const app = document.createElement("metre-app");
    app.model = {
      connection: "connected", selectedKey: sk, sessions: [{ key: sk, label: "Synthetic" }],
      rpc: null,
      memoryEditor: {
        sessionKey: sk, items: [item], loading: false, locked: false,
        supported: true, error: null, busyIds: new Set(),
      },
    };
    const committed = vi.fn((event: Event) => event.stopImmediatePropagation());
    app.addEventListener("memory-edit-committed", committed, true);
    document.body.append(app);
    await app.updateComplete;
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "k", ctrlKey: true, cancelable: true }));
    await app.updateComplete;
    const palette = app.shadowRoot!.querySelector("metre-command-palette")!;
    await palette.updateComplete;
    const option = [...palette.shadowRoot!.querySelectorAll<HTMLElement>('[role="option"]')]
      .find((el) => el.textContent?.includes("项目记忆"));
    expect(option).toBeDefined();
    option!.click();
    await app.updateComplete;
    const dialog = app.shadowRoot!.querySelector<HTMLElement>('section[role="dialog"][aria-label="项目记忆"]')!;
    const editor = dialog.querySelector("metre-memory-editor")!;
    await editor.updateComplete;
    const trigger = editor.shadowRoot!.querySelector<HTMLButtonElement>(".trigger")!;
    return { app, dialog, editor, trigger, committed };
  }

  it("keeps a draft on refresh but never carries it to a matching id in another session", async () => {
    const { app, editor, committed } = await openDialog();
    await beginEdit(editor);
    const memory = app.model.memoryEditor!;
    app.model = { ...app.model, memoryEditor: { ...memory, items: [{ ...item }] } };
    await app.updateComplete;
    await editor.updateComplete;
    expect(editor.shadowRoot!.querySelector("input")?.value).toBe("New draft");

    const key = "synthetic:other";
    app.model = {
      ...app.model, selectedKey: key, sessions: [{ key, label: "Other" }],
      memoryEditor: { ...memory, sessionKey: key, items: [{ ...item, text: "Other text" }] },
    };
    await app.updateComplete;
    const next = app.shadowRoot!.querySelector("metre-memory-editor")!;
    await next.updateComplete;
    expect(next.shadowRoot!.querySelector("input")).toBeNull();
    next.shadowRoot!.querySelector<HTMLButtonElement>(".trigger")!.click();
    await next.updateComplete;
    expect(next.shadowRoot!.querySelector("input")?.value).toBe("Other text");
    expect(committed).not.toHaveBeenCalled();
  });

  it("focuses the edit field and returns to the same unsaved text on repeated Edit", async () => {
    const { app, dialog, editor, trigger, committed } = await openDialog();
    trigger.focus();
    trigger.click();
    await editor.updateComplete;
    const input = editor.shadowRoot!.querySelector("input")!;
    const initialFocus = editor.shadowRoot!.activeElement === input;
    input.focus(); // allow editing even on the broken baseline to expose the separate draft loss
    input.value = "Unsaved synthetic text";
    input.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
    await editor.updateComplete;
    trigger.focus();
    trigger.click();
    await editor.updateComplete;
    const repeated = {
      initialFocus,
      draft: input.value,
      sameField: editor.shadowRoot!.querySelector("input") === input,
      fieldFocused: editor.shadowRoot!.activeElement === input,
    };
    expect(repeated).toEqual({
      initialFocus: true, draft: "Unsaved synthetic text", sameField: true, fieldFocused: true,
    });
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, composed: true, cancelable: true }));
    await editor.updateComplete;
    expect(app.shadowRoot!.contains(dialog)).toBe(true);
    expect(editor.shadowRoot!.querySelector("input")).toBeNull();
    expect(editor.shadowRoot!.querySelector(".text")?.textContent).toBe(item.text);
    expect(editor.shadowRoot!.activeElement).toBe(trigger);
    expect(committed).not.toHaveBeenCalled();
  });

  it("does not take focus back if the user moved to Close before the input appeared", async () => {
    const { dialog, editor, trigger, committed } = await openDialog();
    const close = dialog.querySelector<HTMLButtonElement>('button[aria-label="关闭项目记忆"]')!;
    trigger.focus();
    trigger.click();
    close.focus();
    await editor.updateComplete;
    expect(editor.shadowRoot!.querySelector("input")).not.toBeNull();
    expect(close.matches(":focus")).toBe(true);
    expect(committed).not.toHaveBeenCalled();
  });
});

it("does not reclaim focus moved after Escape cancels the edit", async () => {
  const editor = mount();
  const outside = document.createElement("button");
  document.body.append(outside);
  const input = await beginEdit(editor);
  input.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
  outside.focus();
  await editor.updateComplete;
  expect(editor.shadowRoot!.querySelector("input")).toBeNull();
  expect(document.activeElement).toBe(outside);
});

it("retains the active memory draft and selection when another item is prepended", async () => {
  const editor = mount();
  const input = await beginEdit(editor);
  await editor.updateComplete;
  input.setSelectionRange(1, 4);
  editor.items = [{ ...item, id: "new", text: "Another" }, { ...item }];
  await editor.updateComplete;
  expect(editor.shadowRoot!.activeElement).toBe(input);
  expect(input.value).toBe("New draft");
  expect([input.selectionStart, input.selectionEnd]).toEqual([1, 4]);
  input.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  expect(editor.shadowRoot!.activeElement?.getAttribute("data-memory-edit-trigger")).toBe(item.id);
});

it("rejects an Enter racing removal of the edited memory", async () => {
  const editor = mount();
  const commit = vi.fn();
  editor.addEventListener("memory-edit-committed", commit);
  const input = await beginEdit(editor);
  editor.items = [];
  enter(input);
  await editor.updateComplete;
  expect(commit).not.toHaveBeenCalled();
});

it("does not restore an orphaned draft when a removed ID returns", async () => {
  const editor = mount();
  await beginEdit(editor);
  editor.items = [];
  await editor.updateComplete;
  editor.items = [{ ...item, text: "Replacement" }];
  await editor.updateComplete;
  expect(editor.shadowRoot!.querySelector("input")).toBeNull();
  expect(editor.shadowRoot!.querySelector(".text")?.textContent).toBe("Replacement");
});

it("requires a fresh Enter to save after opening and to reopen after saving", async () => {
  const editor = mount();
  const committed = vi.fn();
  editor.addEventListener("memory-edit-committed", committed);
  const input = await beginEdit(editor);
  const repeat = (isComposing = false) =>
    new KeyboardEvent("keydown", { key: "Enter", repeat: true, isComposing, bubbles: true, cancelable: true });

  expect(input.dispatchEvent(repeat(true))).toBe(true);
  expect(input.dispatchEvent(repeat())).toBe(false);
  await editor.updateComplete;
  expect(committed).not.toHaveBeenCalled();
  expect(editor.shadowRoot!.activeElement).toBe(input);

  enter(input);
  await editor.updateComplete;
  expect(committed).toHaveBeenCalledTimes(1);
  expect(committed.mock.calls[0]![0].detail.text).toBe("New draft");
  const trigger = editor.shadowRoot!.querySelector("button")!;
  expect(editor.shadowRoot!.activeElement).toBe(trigger);
  expect(trigger.dispatchEvent(repeat())).toBe(false);
  expect(trigger.dispatchEvent(repeat(true))).toBe(true);
  expect(trigger.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", cancelable: true }))).toBe(true);
});
