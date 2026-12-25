import { expect, it, vi } from "vitest";
import { createWhiteboardController } from "./whiteboard-controller.ts";

it("restores the original empty board, toolbar controls, dot pattern and selection state", async () => {
  const url = location.href;
  const session = "agent:thinking:parity";
  history.replaceState(null, "", `?session=${session}`);
  const viewKey = `pinkie-whiteboard-view:${session}`;
  const prior = localStorage.getItem(viewKey);
  localStorage.removeItem(viewKey);
  const board = createWhiteboardController({
    win: window as unknown as Window & Record<string, unknown>,
    doc: document,
    request: async () => ({ ok: true, items: [] }),
  });
  try {
    await board.open();
    const dialog = document.querySelector<HTMLElement>(".pk-whiteboard")!;
    const empty = dialog.querySelector<HTMLParagraphElement>(".pk-whiteboard__empty")!;
    expect(empty?.hidden).toBe(false);
    const svg = dialog.querySelector<SVGSVGElement>("svg")!;
    expect(svg.querySelector("pattern circle")?.getAttribute("cx")).toBe("1.5");
    const button = (label: string) =>
      [...dialog.querySelectorAll("button")].find((b) => b.textContent === label)!;
    button("+").click();
    expect(button("125%")).toBeDefined();
    button("125%").click();
    expect(button("100%")).toBeDefined();
    button("−").click();
    expect(button("80%")).toBeDefined();
    button("80%").click();
    expect(dialog.querySelector('[data-tool="select"][aria-pressed="true"]')).not.toBeNull();
    expect(dialog.querySelector('[data-color="sun"][aria-pressed="true"]')).not.toBeNull();
    vi.spyOn(svg, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 350, 380));
    button("便签").click();
    svg.dispatchEvent(new MouseEvent("pointerdown", { clientX: 175, clientY: 190 }));
    svg.dispatchEvent(new MouseEvent("pointerup"));
    expect(dialog.dataset.tool).toBe("select");
    expect(empty.hidden).toBe(true);
    expect(dialog.querySelector(".pk-whiteboard__handle")).not.toBeNull();
    expect(dialog.querySelector("textarea")?.hidden).toBe(false);
  } finally {
    board.dispose();
    history.replaceState(null, "", url);
    if (prior === null) {
      localStorage.removeItem(viewKey);
    } else {
      localStorage.setItem(viewKey, prior);
    }
  }
});
