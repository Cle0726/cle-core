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
      // Hidden tools and drawers have no layout box. Open each surface before measuring it.
      const visibleButtonsFit = () => {
        for (const button of dialog.querySelectorAll<HTMLButtonElement>("button")) {
          if (button.closest("[hidden]")) {
            continue;
          }
          const rect = button.getBoundingClientRect();
          expect(rect.width, button.title).toBeGreaterThan(0);
          expect(rect.left, button.title).toBeGreaterThanOrEqual(box.left);
          expect(rect.right, button.title).toBeLessThanOrEqual(box.right);
          expect(rect.bottom, button.title).toBeLessThanOrEqual(box.bottom);
        }
      };
      visibleButtonsFit();
      const more = dialog.querySelector<HTMLButtonElement>('[aria-label="更多"]')!;
      const files = dialog.querySelector<HTMLElement>(".pk-whiteboard__files")!;
      expect(files.hidden).toBe(true);
      more.click();
      expect(files.hidden).toBe(false);
      expect(files.textContent).toContain("导入 MD");
      expect(files.textContent).toContain("导出 PNG");
      visibleButtonsFit();
      more.click();
      dialog.dispatchEvent(
        new KeyboardEvent("keydown", { key: "f", ctrlKey: true, bubbles: true }),
      );
      const input = dialog.querySelector<HTMLInputElement>(".pk-whiteboard__find-input")!;
      expect(doc.activeElement).toBe(input);
      visibleButtonsFit();
      input.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
      expect(dialog.querySelector<HTMLElement>(".pk-whiteboard__context")!.hidden).toBe(true);
      dialog.querySelector<HTMLButtonElement>('button[data-tool="ink"]')!.click();
      expect(dialog.querySelector<HTMLElement>(".pk-whiteboard__ink-widths")!.hidden).toBe(false);
      visibleButtonsFit();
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

it("moves the live editor to a separate document, keeps the original session and reclaims it on close", async () => {
  const owner = document.createElement("iframe");
  const popup = document.createElement("iframe");
  document.body.append(owner, popup);
  const doc = owner.contentDocument!;
  const win = owner.contentWindow!;
  const child = popup.contentWindow!;
  doc.documentElement.dataset.pinkieWhiteboardWindow = "1";
  const pane = Object.assign(doc.createElement("openclaw-chat-pane"), {
    state: { sessionKey: "agent:thinking:popup" },
  });
  doc.body.append(pane);
  const writes: unknown[] = [];
  const board = createWhiteboardController({
    win: win as unknown as Window & Record<string, unknown>,
    doc,
    request: async (method, params) => {
      if (method.endsWith(".apply")) {
        writes.push(params);
        return { applied: [] };
      }
      return {
        rev: 1,
        items: [
          {
            id: "note01",
            kind: "note",
            text: "计划",
            color: "sun",
            rev: 1,
            x: 40,
            y: 50,
            w: 140,
            h: 120,
          },
        ],
      };
    },
  });
  const open = vi.spyOn(win, "open").mockReturnValueOnce(null).mockReturnValue(child);
  const close = vi.spyOn(child, "close").mockImplementation(() => {});
  try {
    // Default pop-out is attempted automatically on open(); if popup is blocked, stay in-window cleanly.
    await board.open();
    const dialog = doc.querySelector<HTMLElement>(".pk-whiteboard")!;
    const toggle = dialog.querySelector<HTMLButtonElement>(".pk-whiteboard__detach")!;
    const item = dialog.querySelector<SVGGElement>('[data-id="note01"]')!;
    expect(toggle.hidden).toBe(false);
    expect(dialog.ownerDocument).toBe(doc);
    expect(dialog.textContent).toContain("独立窗口没能打开");
    toggle.click();
    expect(open).toHaveBeenCalledWith(
      "about:blank#pinkie-whiteboard",
      "_blank",
      expect.stringContaining("popup"),
    );
    await vi.waitFor(() => expect(dialog.ownerDocument === child.document).toBe(true));
    expect(child.document.querySelector('[data-id="note01"]')).toBe(item);
    expect(dialog.getBoundingClientRect().width).toBe(child.innerWidth);
    expect(pane.inert).toBe(false);
    expect(dialog.getAttribute("aria-modal")).toBe("false");
    expect(toggle.textContent).toBe("收回");
    pane.state.sessionKey = "agent:thinking:other";
    board.syncEntry();
    dialog.dispatchEvent(new KeyboardEvent("keydown", { key: "a", ctrlKey: true }));
    dialog.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight" }));
    await vi.waitFor(() => expect(writes[0]).toMatchObject({ key: "agent:thinking:popup" }));
    toggle.click();
    expect(dialog.ownerDocument).toBe(child.document);
    pane.state.sessionKey = "agent:thinking:popup";
    toggle.click();
    expect(dialog.ownerDocument).toBe(doc);
    expect(pane.inert).toBe(true);
    expect(close).toHaveBeenCalledTimes(1);
    dialog.dispatchEvent(new KeyboardEvent("keydown", { key: "z", ctrlKey: true }));
    expect(dialog.querySelector('[data-id="note01"] rect')?.getAttribute("x")).toBe("40");
    toggle.click();
    await vi.waitFor(() => expect(dialog.ownerDocument === child.document).toBe(true));
    child.dispatchEvent(new Event("pinkie:whiteboard-close"));
    expect(dialog.ownerDocument).toBe(doc);
    expect(board.isOpen()).toBe(false);
    expect(pane.inert).toBe(false);
    // Re-opening after closing a popped-out whiteboard pops straight out again by default.
    await board.open();
    await vi.waitFor(() => expect(dialog.ownerDocument === child.document).toBe(true));
  } finally {
    board.dispose();
    owner.remove();
    popup.remove();
    vi.restoreAllMocks();
  }
});
