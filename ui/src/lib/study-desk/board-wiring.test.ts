/* @vitest-environment jsdom */

// N15 board wiring: the native controller registers the "board" view itself, so the
// retired laolao-study-desk-board injection is no longer needed. No window.__* globals.
import { afterEach, describe, expect, it, vi } from "vitest";
import { buildMockTodayData, createDeskKit, createStudyDeskController } from "./index.ts";

afterEach(() => {
  document.body.innerHTML = "";
  delete document.documentElement.dataset.pinkieStudyDesk;
  delete document.documentElement.dataset.laolaoMode;
  delete document.documentElement.dataset.themeMode;
  document.documentElement.removeAttribute("data-pinkie-night");
  document.documentElement.removeAttribute("data-pinkie-desk-preview");
  document.documentElement.removeAttribute("data-pinkie-desk-entry");
});

function makeRequest() {
  return vi.fn(async (method: string) => {
    if (method.endsWith(".desk.metrics")) {
      return {
        minutes: { total: 45, delta: 0.2, series: [10, 15, 20] },
        answered: { total: 12, independentRate: 0.75, series: [4, 4, 4] },
        reviews: { done: 8, backlog: 2, series: [3, 5] },
        streak: { current: 5, best: 9, series: [1, 1, 1] },
        learning: { total: 144, learned: 20, practiced: 10, mastered: 4, learnedNotPracticed: 10 },
        pace: null,
      };
    }
    if (method.endsWith(".desk.digest")) {
      return { rows: [{ id: "E1", label: "近 7 天", values: { minutes: 45 } }] };
    }
    if (method.endsWith(".desk.insight")) {
      return {
        status: "ok",
        headline: "稳步<em>前进</em>",
        findings: [{ text: "保持节奏", evidence: ["E1"] }],
      };
    }
    if (method === "pinkie.learning.ref.receipts") {
      return { receipts: [] };
    }
    if (method.endsWith(".desk.today")) {
      return buildMockTodayData();
    }
    return {};
  });
}

describe("study-desk board wiring", () => {
  it("registers the board view natively and mounts it in a pane", async () => {
    document.documentElement.dataset.laolaoMode = "learning";
    document.documentElement.setAttribute("data-pinkie-desk-preview", "1");
    const req = makeRequest();
    const desk = createStudyDeskController({
      gwRequest: req,
      getSessionKey: () => "agent:learning:main",
      deskKit: () => createDeskKit(),
      randomId: () => "33333333-3333-4333-8333-333333333333",
    });
    try {
      desk.reconcile();
      desk.go("board");
      const root = document.getElementById("pinkie-study-desk");
      expect(root).not.toBeNull();
      await vi.waitFor(() => expect(root?.querySelectorAll(".b-metric").length).toBe(4));
      expect(root?.querySelector(".b-headline em")?.textContent).toBe("前进");
      expect(req.mock.calls.some(([m]) => String(m).endsWith(".desk.metrics"))).toBe(true);
    } finally {
      desk.destroy();
    }
    expect(document.getElementById("pinkie-study-desk")).toBeNull();
  });

  it("lets a host re-register board without throwing and publishes no window globals", async () => {
    document.documentElement.dataset.laolaoMode = "learning";
    document.documentElement.setAttribute("data-pinkie-desk-preview", "1");
    const before = Object.keys(window).filter((k) => k.startsWith("__"));
    const desk = createStudyDeskController({
      gwRequest: makeRequest(),
      getSessionKey: () => "agent:learning:main",
      deskKit: () => createDeskKit(),
    });
    try {
      desk.reconcile();
      const off = desk.registerView("board", {
        title: "看板",
        mount: (pane: HTMLElement) => {
          pane.append(Object.assign(document.createElement("div"), { className: "legacy-board" }));
        },
      });
      expect(typeof off).toBe("function");
      desk.go("board");
      const root = document.getElementById("pinkie-study-desk");
      // The re-registered board replaces the native one while it is registered.
      expect(root?.querySelector(".legacy-board")).not.toBeNull();
      expect(root?.querySelectorAll(".b-metric").length).toBe(0);
      off();
      // Retiring the host board sends its pane back to today and leaves no legacy DOM.
      expect(root?.querySelector(".legacy-board")).toBeNull();
      expect(root?.querySelectorAll(".b-metric").length).toBe(0);
      // The override is gone for good (the native board is not silently restored),
      // and going to the retired view again must not throw or resurrect the old DOM.
      expect(() => desk.go("board")).not.toThrow();
      expect(root?.querySelector(".legacy-board")).toBeNull();
    } finally {
      desk.destroy();
    }
    expect(Object.keys(window).filter((k) => k.startsWith("__"))).toEqual(before);
  });
});
