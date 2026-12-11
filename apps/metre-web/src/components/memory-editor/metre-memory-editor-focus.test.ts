// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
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
