import { expect, it, vi } from "vitest";
import { createWhiteboardController } from "./whiteboard-controller.ts";

it("keeps note and group editors inside the canvas even when zoomed past its width", async () => {
  const url = location.href;
  const key = "agent:thinking:editor-edges";
  const viewKey = `pinkie-whiteboard-view:${key}`;
  const previousView = localStorage.getItem(viewKey);
  localStorage.removeItem(viewKey);
  history.replaceState(null, "", `?session=${key}`);
  const request = vi.fn(async () => ({ ok: true, items: [] }));
  const board = createWhiteboardController({
    win: window as unknown as Window & Record<string, unknown>,
    doc: document,
    request,
  });
  try {
    board.open();
    await Promise.resolve();
    const dialog = document.querySelector<HTMLElement>(".pk-whiteboard")!;
    const canvas = dialog.querySelector<SVGSVGElement>(".pk-whiteboard__svg")!;
    const editor = dialog.querySelector<HTMLTextAreaElement>(".pk-whiteboard__edit")!;
    vi.spyOn(canvas, "getBoundingClientRect").mockReturnValue(new DOMRect(20, 80, 350, 380));
    const place = (tool: string, x: number, y: number) => {
      dialog.querySelector<HTMLButtonElement>(`button[data-tool="${tool}"]`)!.click();
      canvas.dispatchEvent(new MouseEvent("pointerdown", { clientX: x + 20, clientY: y + 80 }));
      canvas.dispatchEvent(new MouseEvent("pointerup"));
      expect(document.activeElement).toBe(editor);
      expect(editor.hidden).toBe(false);
      const { left, top, width, height } = editor.style;
      editor.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
      return [left, top, width, height].map((value) => Number.parseFloat(value));
    };
    expect(place("note", 10, 10)).toEqual([0, 0, 160, 120]);
    expect(place("note", 340, 370)).toEqual([190, 260, 160, 120]);
    expect(place("note", 180, 135)).toEqual([100, 75, 160, 120]);
    for (let i = 0; i < 7; i++) {
      dialog.dispatchEvent(new KeyboardEvent("keydown", { key: "=" }));
    }
    expect(place("note", 340, 370)).toEqual([0, 0, 350, 380]);
    expect(place("box", 340, 370)).toEqual([0, 344, 350, 36]);
  } finally {
    board.dispose();
    history.replaceState(null, "", url);
    if (previousView === null) {
      localStorage.removeItem(viewKey);
    } else {
      localStorage.setItem(viewKey, previousView);
    }
  }
});
