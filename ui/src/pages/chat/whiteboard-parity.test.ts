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
    const svg = dialog.querySelector<SVGSVGElement>(".pk-whiteboard__svg")!;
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

it("does not turn a denied get into a successful empty board", async () => {
  const url = location.href;
  history.replaceState(null, "", "?session=agent:thinking:denied");
  const board = createWhiteboardController({
    win: window as unknown as Window & Record<string, unknown>,
    doc: document,
    request: async () => ({ ok: false, error: "本地拒绝" }),
  });
  try {
    await board.open();
    expect(document.querySelector(".pk-whiteboard__status")?.textContent).toBe(
      "白板没连上：本地拒绝",
    );
    expect(document.querySelector<HTMLElement>(".pk-whiteboard__empty")?.hidden).toBe(true);
  } finally {
    board.dispose();
    history.replaceState(null, "", url);
  }
});

it("reconciles a denied write from a full server snapshot", async () => {
  const url = location.href;
  const key = "agent:thinking:reconcile";
  history.replaceState(null, "", `?session=${key}`);
  const request = vi.fn(async (method: string) =>
    method === "pinkie.whiteboard.apply"
      ? { ok: false, error: "本地拒绝" }
      : { ok: true, items: [], rev: 7 },
  );
  const board = createWhiteboardController({
    win: window as unknown as Window & Record<string, unknown>,
    doc: document,
    request,
  });
  try {
    await board.open();
    const dialog = document.querySelector<HTMLElement>(".pk-whiteboard")!;
    dialog.querySelector<HTMLButtonElement>('[data-tool="note"]')!.click();
    const svg = dialog.querySelector<SVGSVGElement>(".pk-whiteboard__svg")!;
    svg.dispatchEvent(new MouseEvent("pointerdown", { clientX: 175, clientY: 190 }));
    svg.dispatchEvent(new MouseEvent("pointerup"));
    await vi.waitFor(() => {
      expect(request.mock.calls.map(([method]) => method)).toEqual([
        "pinkie.whiteboard.get",
        "pinkie.whiteboard.apply",
        "pinkie.whiteboard.get",
      ]);
    });
    expect(request).toHaveBeenLastCalledWith("pinkie.whiteboard.get", { key, since: 0 });
    expect(dialog.querySelector(".pk-whiteboard__status")?.textContent).toBe("没存上：本地拒绝");
    expect(dialog.querySelector<HTMLElement>(".pk-whiteboard__empty")?.hidden).toBe(false);
  } finally {
    board.dispose();
    history.replaceState(null, "", url);
  }
});
