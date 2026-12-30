import { expect, it, vi } from "vitest";
import { createWhiteboardController } from "./whiteboard-controller.ts";
import whiteboardCss from "../../styles/chat/whiteboard.css?raw";

it.each([
  [1440, "day"],
  [1024, "day"],
  [820, "day"],
  [1440, "night"],
  [1024, "night"],
  [820, "night"],
] as const)("places the actual whiteboard below native controls at %spx (%s)", (width, theme) => {
  const frame = document.createElement("iframe");
  frame.style.cssText = `width:${width}px;height:900px;border:0;display:block`;
  document.body.append(frame);
  const doc = frame.contentDocument!;
  const win = frame.contentWindow!;
  doc.documentElement.toggleAttribute("data-pinkie-night", theme === "night");
  const style = doc.createElement("style");
  style.textContent = whiteboardCss;
  doc.head.append(style);
  const topbar = doc.createElement("div");
  topbar.className = "topbar";
  topbar.style.cssText = "position:fixed;top:0;left:0;right:0;height:44px";
  const drag = doc.createElement("div");
  drag.id = "pinkie-native-drag-strip";
  drag.style.cssText = "position:fixed;top:0;left:50px;width:200px;height:34px";
  const controls = doc.createElement("div");
  controls.id = "pinkie-native-window-controls";
  controls.style.cssText = "position:fixed;top:4px;right:12px;width:190px;height:36px";
  const closed = doc.createElement("div");
  closed.id = "fixture-prior-inert";
  closed.inert = true;
  doc.body.append(topbar, drag, controls, closed);
  const pane = doc.createElement("openclaw-chat-pane") as HTMLElement & {
    state: { sessionKey: string };
  };
  pane.state = { sessionKey: "agent:thinking:overlay-browser" };
  doc.body.append(pane);
  const board = createWhiteboardController({
    win: win as unknown as Window & Record<string, unknown>,
    doc,
    request: async () => ({ ok: true, items: [] }),
  });
  try {
    board.open();
    const dialog = doc.querySelector<HTMLElement>(".pk-whiteboard")!;
    const scrim = doc.querySelector<HTMLElement>(".pk-whiteboard__scrim")!;
    expect(board.isOpen()).toBe(true);
    expect(dialog.getBoundingClientRect().top).toBe(52);
    expect(dialog.getAttribute("aria-modal")).toBe("true");
    expect(scrim.hidden).toBe(false);
    const alpha = Number(
      win.getComputedStyle(scrim).backgroundColor.split(",").at(-1)?.slice(0, -1),
    );
    if (theme === "night") {
      expect(alpha).toBeGreaterThanOrEqual(0.6);
    } else {
      expect(alpha).toBe(0.48);
    }
    expect(topbar.inert).toBe(true);
    expect(controls.inert).toBe(false);
    expect(drag.inert).toBe(false);
    const top = dialog.style.top;
    dialog.style.removeProperty("top");
    expect(dialog.getBoundingClientRect().top).toBeLessThan(topbar.getBoundingClientRect().bottom);
    dialog.style.top = top;

    controls.style.height = "53.5px";
    win.dispatchEvent(new Event("resize"));
    expect(dialog.getBoundingClientRect().top).toBe(66);
    // Ignore zero-height and below-header candidates, and reset to CSS when none remain.
    topbar.style.top = "80px";
    controls.style.display = "none";
    drag.style.display = "none";
    win.dispatchEvent(new Event("resize"));
    expect(dialog.style.top).toBe("");

    board.close();
    expect(topbar.inert).toBe(false);
    expect(closed.inert).toBe(true);
    expect(scrim.hidden).toBe(true);
    controls.style.display = "";
    win.dispatchEvent(new Event("resize"));
    expect(dialog.style.top).toBe("");
    board.open();
    expect(dialog.getBoundingClientRect().top).toBe(66);
  } finally {
    board.dispose();
    frame.remove();
  }
});

it.each([
  [1440, "day"],
  [820, "night"],
  [390, "day"],
] as const)(
  "keeps the original open/edit controls and canvas reachable at %spx (%s)",
  async (width, theme) => {
    const frame = document.createElement("iframe");
    frame.style.cssText = `width:${width}px;height:800px;border:0;display:block`;
    document.body.append(frame);
    const doc = frame.contentDocument!;
    const win = frame.contentWindow!;
    doc.documentElement.toggleAttribute("data-pinkie-night", theme === "night");
    const style = doc.createElement("style");
    style.textContent = whiteboardCss;
    doc.head.append(style);
    const pane = doc.createElement("openclaw-chat-pane") as HTMLElement & {
      state: { sessionKey: string };
    };
    pane.state = { sessionKey: "agent:thinking:parity-layout" };
    doc.body.append(pane);
    const board = createWhiteboardController({
      win: win as unknown as Window & Record<string, unknown>,
      doc,
      request: async () => ({ ok: true, items: [] }),
    });
    try {
      await board.open();
      const dialog = doc.querySelector<HTMLElement>(".pk-whiteboard")!;
      const stage = dialog.querySelector<HTMLElement>(".pk-whiteboard__stage")!;
      const svg = dialog.querySelector<SVGSVGElement>(".pk-whiteboard__svg")!;
      const empty = dialog.querySelector<HTMLParagraphElement>(".pk-whiteboard__empty")!;
      expect(empty.hidden).toBe(false);
      const box = dialog.getBoundingClientRect();
      expect(box.left).toBe(width > 900 ? 24 : 8);
      expect(box.right).toBe(width - box.left);
      expect(win.getComputedStyle(dialog).backgroundColor).toBe(
        theme === "night" ? "rgb(35, 35, 38)" : "rgb(255, 255, 255)",
      );
      for (const button of dialog.querySelectorAll<HTMLButtonElement>("button")) {
        const rect = button.getBoundingClientRect();
        expect(rect.left).toBeGreaterThanOrEqual(box.left);
        expect(rect.right).toBeLessThanOrEqual(box.right);
      }
      dialog.querySelector<HTMLButtonElement>('button[data-tool="note"]')!.click();
      const rect = svg.getBoundingClientRect();
      // Synthetic pointer events do not have a browser-managed active pointer.
      vi.spyOn(svg, "setPointerCapture").mockImplementation(() => {});
      svg.dispatchEvent(
        new MouseEvent("pointerdown", {
          clientX: rect.left + rect.width / 2,
          clientY: rect.top + rect.height / 2,
        }),
      );
      svg.dispatchEvent(new MouseEvent("pointerup"));
      const editor = dialog.querySelector<HTMLTextAreaElement>("textarea")!;
      expect(editor.hidden).toBe(false);
      expect(empty.hidden).toBe(true);
      expect(dialog.dataset.tool).toBe("select");
      const editRect = editor.getBoundingClientRect();
      const stageRect = stage.getBoundingClientRect();
      expect(editRect.left).toBeGreaterThanOrEqual(stageRect.left);
      expect(editRect.right).toBeLessThanOrEqual(stageRect.right);
      expect(editRect.top).toBeGreaterThanOrEqual(stageRect.top);
      expect(editRect.bottom).toBeLessThanOrEqual(stageRect.bottom);
    } finally {
      board.dispose();
      frame.remove();
      vi.restoreAllMocks();
    }
  },
);

it("supports shrinking into a non-blocking floating resizable window and restoring full size", async () => {
  const frame = document.createElement("iframe");
  frame.style.cssText = "width:1440px;height:900px;border:0;display:block";
  document.body.append(frame);
  const doc = frame.contentDocument!;
  const win = frame.contentWindow!;
  const style = doc.createElement("style");
  style.textContent = whiteboardCss;
  doc.head.append(style);
  const topbar = doc.createElement("div");
  topbar.className = "topbar";
  topbar.style.cssText = "position:fixed;top:0;left:0;right:0;height:44px";
  const pane = doc.createElement("openclaw-chat-pane") as HTMLElement & {
    state: { sessionKey: string };
  };
  pane.state = { sessionKey: "agent:learning:floating-resize" };
  doc.body.append(topbar, pane);
  win.localStorage.removeItem("pinkie-whiteboard-window");
  const board = createWhiteboardController({
    win: win as unknown as Window & Record<string, unknown>,
    doc,
    request: async () => ({
      ok: true,
      rev: 1,
      items: [
        {
          id: "ip111111",
          kind: "ink",
          rev: 1,
          by: "pinkie",
          points: [
            [10, 10],
            [120, 80],
          ],
          width: 3,
          color: "sky",
        },
      ],
    }),
  });
  try {
    await board.open();
    const dialog = doc.querySelector<HTMLElement>(".pk-whiteboard")!;
    const scrim = doc.querySelector<HTMLElement>(".pk-whiteboard__scrim")!;
    const toggleBtn = dialog.querySelector<HTMLButtonElement>(
      '[data-action="toggle-window-size"]',
    )!;
    expect(dialog.classList.contains("is-floating")).toBe(false);
    expect(topbar.inert).toBe(true);
    expect(scrim.hidden).toBe(false);

    // Toggle to floating compact mode: releases scrim & inert so chat stays interactive!
    toggleBtn.click();
    expect(dialog.classList.contains("is-floating")).toBe(true);
    expect(dialog.getAttribute("aria-modal")).toBe("false");
    expect(scrim.hidden).toBe(true);
    expect(topbar.inert).toBe(false);
    const floatingRect = dialog.getBoundingClientRect();
    expect(floatingRect.width).toBeLessThan(1200);
    expect(floatingRect.top).toBeGreaterThanOrEqual(52);

    // Drag south-east resize grip to shrink window further
    const seGrip = dialog.querySelector<HTMLElement>('[data-win-resize="se"]')!;
    seGrip.dispatchEvent(
      new PointerEvent("pointerdown", {
        pointerId: 7,
        button: 0,
        pointerType: "mouse",
        clientX: floatingRect.right,
        clientY: floatingRect.bottom,
        bubbles: true,
      }),
    );
    win.dispatchEvent(
      new PointerEvent("pointermove", {
        pointerId: 7,
        clientX: floatingRect.right - 120,
        clientY: floatingRect.bottom - 90,
        bubbles: true,
      }),
    );
    win.dispatchEvent(new PointerEvent("pointerup", { pointerId: 7, bubbles: true }));
    const resizedRect = dialog.getBoundingClientRect();
    expect(resizedRect.width).toBeCloseTo(floatingRect.width - 120, 0);
    expect(resizedRect.height).toBeCloseTo(floatingRect.height - 90, 0);

    // Restore back to full modal
    toggleBtn.click();
    expect(dialog.classList.contains("is-floating")).toBe(false);
    expect(scrim.hidden).toBe(false);
    expect(topbar.inert).toBe(true);
  } finally {
    win.localStorage.removeItem("pinkie-whiteboard-window");
    board.dispose();
    frame.remove();
  }
});
