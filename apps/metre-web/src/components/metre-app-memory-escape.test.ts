/* @vitest-environment jsdom */
import { afterEach, describe, expect, it, vi } from "vitest";
import { ShortcutRouter } from "../a11y/shortcut-router.js";
import "./metre-app.js";

const memory = {
  id: "fixture-escape",
  category: "general",
  categoryName: "General",
  text: "Original memory",
  pinned: false,
  updatedAt: 1,
};

afterEach(() => document.body.replaceChildren());

function escape(target: EventTarget, isComposing = false): KeyboardEvent {
  const event = new KeyboardEvent("keydown", {
    key: "Escape",
    bubbles: true,
    composed: true,
    cancelable: true,
    isComposing,
  });
  target.dispatchEvent(event);
  return event;
}

async function openEdit() {
  const sessionKey = "agent:metre:memory-escape-fixture";
  const request = vi.fn(async (method: string, _params: Readonly<Record<string, unknown>>) => {
    if (method === "pinkie.metre.memory") {
      return { ok: true, items: [memory] };
    }
    if (method === "chat.history") {
      return { sessionKey, messages: [] };
    }
    return {
      threadId: sessionKey,
      mode: "snapshot",
      events: [],
      lastSequence: 0,
      synchronized: true,
    };
  });
  const app = document.createElement("metre-app");
  app.model = {
    connection: "connected",
    sessions: [{ key: sessionKey, label: "Test session" }],
    selectedKey: sessionKey,
    rpc: { request },
  };
  document.body.append(app);
  await app.updateComplete;
  window.dispatchEvent(new KeyboardEvent("keydown", { key: "k", ctrlKey: true, cancelable: true }));
  await app.updateComplete;
  const palette = app.shadowRoot!.querySelector("metre-command-palette")!;
  const command = [...palette.shadowRoot!.querySelectorAll<HTMLElement>('[role="option"]')].find(
    (option) => option.textContent?.includes("项目记忆"),
  );
  expect(command).toBeDefined();
  command!.click();
  const dialogSelector = 'section[role="dialog"][aria-label="项目记忆"]';
  const dialog = () => app.shadowRoot!.querySelector(dialogSelector);
  await vi.waitFor(() => {
    expect(
      dialog()?.querySelector("metre-memory-editor")?.shadowRoot?.querySelector(".trigger"),
    ).toBeTruthy();
  });
  const editor = dialog()!.querySelector("metre-memory-editor")!;
  const trigger = editor.shadowRoot!.querySelector<HTMLButtonElement>(".trigger")!;
  trigger.focus();
  trigger.click();
  await editor.updateComplete;
  const input = editor.shadowRoot!.querySelector<HTMLInputElement>("input")!;
  input.focus();
  input.value = "Uncommitted draft";
  input.dispatchEvent(new Event("input", { bubbles: true }));
  const committed = vi.fn();
  editor.addEventListener("memory-edit-committed", committed);
  return { app, dialog, editor, trigger, input, request, committed };
}

describe("project memory Escape inside the real live overlay", () => {
  it("does not defer Escape past an active lock-or-modal shortcut layer", () => {
    const router = new ShortcutRouter();
    const overlay = vi.fn(() => true);
    const lock = vi.fn(() => true);
    router.registerLayer({ id: "overlay", isActive: () => true, handle: overlay });
    router.registerLayer({ id: "lock-or-modal", isActive: () => true, handle: lock });
    expect(
      router.dispatch({
        key: "Escape",
        isComposing: false,
        metaKey: false,
        ctrlKey: false,
        shiftKey: false,
        isLocalEscapeTarget: true,
      }),
    ).toBe(true);
    expect(lock).toHaveBeenCalledOnce();
    expect(overlay).not.toHaveBeenCalled();
  });
  it("cancels the nested inline edit and focuses Edit, then closes only the overlay on the next press", async () => {
    const { app, dialog, editor, trigger, input, request, committed } = await openEdit();
    const before = dialog();
    expect(editor.shadowRoot!.activeElement).toBe(input);

    expect(escape(input).defaultPrevented).toBe(true);
    await app.updateComplete;
    await editor.updateComplete;
    expect(editor.shadowRoot!.querySelector("input")).toBeNull();
    expect(dialog()).toBe(before);
    expect(editor.shadowRoot!.activeElement).toBe(trigger);
    expect(editor.shadowRoot!.querySelector(".text")?.textContent).toBe(memory.text);
    expect(committed).not.toHaveBeenCalled();
    expect(request.mock.calls.filter(([method]) => method === "pinkie.metre.memory")).toEqual([
      ["pinkie.metre.memory", { sessionKey: "agent:metre:memory-escape-fixture", action: "list" }],
    ]);

    expect(escape(trigger).defaultPrevented).toBe(true);
    await app.updateComplete;
    expect(dialog()).toBeNull();
  });

  it("leaves a composing Escape alone, while a deliberate window-level Escape still closes the overlay", async () => {
    const { app, dialog, editor, input, committed } = await openEdit();
    expect(escape(input, true).defaultPrevented).toBe(false);
    await app.updateComplete;
    await editor.updateComplete;
    expect(dialog()).not.toBeNull();
    expect(editor.shadowRoot!.activeElement).toBe(input);
    expect(input.value).toBe("Uncommitted draft");
    expect(committed).not.toHaveBeenCalled();

    expect(escape(window).defaultPrevented).toBe(true);
    await app.updateComplete;
    expect(dialog()).toBeNull();
  });
});
