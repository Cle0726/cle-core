import { expect, it, vi } from "vitest";
import { createWhiteboardController } from "./whiteboard-controller.ts";

it("does not consume candidate Enter/Escape in the native whiteboard textarea", async () => {
  const url = location.href;
  const key = "agent:thinking:ime-browser";
  history.replaceState(null, "", `?session=${key}`);
  const board = createWhiteboardController({
    win: window as unknown as Window & Record<string, unknown>,
    doc: document,
    request: async () => ({ ok: true, items: [] }),
  });
  try {
    board.open();
    await Promise.resolve();
    const dialog = document.querySelector<HTMLElement>(".pk-whiteboard")!;
    const canvas = dialog.querySelector<SVGSVGElement>(".pk-whiteboard__svg")!;
    const editor = dialog.querySelector<HTMLTextAreaElement>(".pk-whiteboard__edit")!;
    vi.spyOn(canvas, "getBoundingClientRect").mockReturnValue(new DOMRect(20, 80, 350, 380));
    // Synthetic pointer events do not have a browser-managed active pointer.
    vi.spyOn(canvas, "setPointerCapture").mockImplementation(() => {});
    dialog.querySelector<HTMLButtonElement>('button[data-tool="box"]')!.click();
    canvas.dispatchEvent(
      new PointerEvent("pointerdown", { clientX: 100, clientY: 150, pointerId: 1 }),
    );
    canvas.dispatchEvent(new PointerEvent("pointerup", { pointerId: 1 }));
    expect(document.activeElement).toBe(editor);
    editor.value = "候选内容";
    const bubbled = vi.fn();
    dialog.addEventListener("keydown", bubbled);
    for (const fields of [
      { key: "Enter", isComposing: true },
      { key: "Enter", keyCode: 229 },
      { key: "Escape", isComposing: true },
      { key: "Escape", keyCode: 229 },
    ]) {
      const event = new KeyboardEvent("keydown", { ...fields, bubbles: true, cancelable: true });
      editor.dispatchEvent(event);
      expect(event.defaultPrevented).toBe(false);
      expect(editor.hidden).toBe(false);
      expect(document.activeElement).toBe(editor);
      expect(board.isOpen()).toBe(true);
      expect(editor.value).toBe("候选内容");
    }
    expect(bubbled).not.toHaveBeenCalled();
    const enter = new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true });
    editor.dispatchEvent(enter);
    expect(enter.defaultPrevented).toBe(true);
    expect(editor.hidden).toBe(true);
    expect(board.isOpen()).toBe(true);
  } finally {
    board.dispose();
    history.replaceState(null, "", url);
    localStorage.removeItem(`pinkie-whiteboard-view:${key}`);
    vi.restoreAllMocks();
  }
});
