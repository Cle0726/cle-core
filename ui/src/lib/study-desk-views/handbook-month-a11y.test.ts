/* @vitest-environment jsdom */
import { describe, expect, it, vi } from "vitest";
import {
  createHandbookController,
  type HandbookMonthData,
  type HandbookMonthDay,
} from "./handbook.ts";

function day(n: number, flags: Partial<HandbookMonthDay> = {}): HandbookMonthDay {
  return { day: n, weekday: (n - 1) % 7, exams: [], festivals: [], ...flags };
}

async function renderMonth(days: HandbookMonthDay[], today: string) {
  const data: HandbookMonthData = {
    month: "2026-11",
    prev: "2026-10",
    next: "2026-12",
    today,
    studiedDays: 0,
    days,
  };
  const unexpected = vi.fn((): never => {
    throw new Error("The month fixture is display-only");
  });
  const controller = createHandbookController({
    kit: {
      button(label) {
        const button = document.createElement("button");
        button.textContent = label;
        return button;
      },
      note: unexpected,
      stamp: unexpected,
      refChip: unexpected,
      stars: unexpected,
    },
  });
  const host = document.createElement("div");
  document.body.append(host);
  try {
    controller.mountMonth(host, {
      request: <T>() => Promise.resolve(data as T),
      local: unexpected,
      go: unexpected,
    });
    await vi.waitFor(() => expect(host.getAttribute("aria-busy")).toBe("false"));
    expect(unexpected).not.toHaveBeenCalled();
    return [...host.querySelectorAll<HTMLElement>('[role="gridcell"]')];
  } finally {
    host.remove();
  }
}

describe("handbook month current date", () => {
  it.each([2, 3])(
    "marks only the visually current day (%i), without selecting or focusing it",
    async (n) => {
      const cells = await renderMonth(
        [1, 2, 3, 4].map((i) => day(i, { today: i === n, future: i > n })),
        `2026-11-0${n}`,
      );
      expect(cells).toHaveLength(4);
      expect(cells.map((cell) => cell.getAttribute("aria-current"))).toEqual(
        [1, 2, 3, 4].map((i) => (i === n ? "date" : null)),
      );
      for (const [i, cell] of cells.entries()) {
        expect(cell.getAttribute("data-today")).toBe(i + 1 === n ? "" : null);
        expect(cell.getAttribute("data-future")).toBe(i + 1 > n ? "" : null);
        expect(cell.getAttribute("aria-label")).toBe(`11 月 ${i + 1} 日`);
        expect(cell.title).toBe(cell.getAttribute("aria-label"));
        expect(cell.hasAttribute("aria-selected")).toBe(false);
        expect(cell.tabIndex).toBe(-1);
      }
    },
  );

  it("preserves the label and flags of a current weekend holiday", async () => {
    const [cell] = await renderMonth(
      [day(1, { today: true, off: true, lunar: "廿三", exams: ["测验"], festivals: ["假日"] })],
      "2026-11-01",
    );
    expect(cell.getAttribute("aria-current")).toBe("date");
    expect(cell.dataset.today).toBe("");
    expect(cell.dataset.off).toBe("");
    expect(cell.dataset.weekend).toBe("");
    expect(cell.dataset.future).toBeUndefined();
    expect(cell.getAttribute("aria-label")).toBe("11 月 1 日，廿三，测验，假日，休");
    expect(cell.title).toBe(cell.getAttribute("aria-label"));
  });

  it.each(["2026-12-02", "2026-11-02"])(
    "never infers a current cell from the month header (%s)",
    async (today) => {
      const cells = await renderMonth(
        [day(1, { off: true }), day(2), day(3, { future: true, off: false })],
        today,
      );
      expect(cells).toHaveLength(3);
      expect(cells.every((cell) => !cell.matches("[aria-current],[data-today]"))).toBe(true);
      expect(cells.map((cell) => cell.getAttribute("data-off"))).toEqual(["", null, null]);
      expect(cells.map((cell) => cell.getAttribute("data-future"))).toEqual([null, null, ""]);
    },
  );
});
