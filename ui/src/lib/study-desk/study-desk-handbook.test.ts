import { afterEach, describe, expect, it, vi } from "vitest";
import { createHandbookController } from "../study-desk-views/handbook.ts";
import { createDeskKit, createStudyDeskController } from "./index.ts";
import type { StudyDeskControllerOptions } from "./study-desk.ts";
import type { StudyDeskRequestFn } from "./types.ts";

afterEach(() => {
  document.body.innerHTML = "";
  document.documentElement.removeAttribute("data-pinkie-night");
  delete document.documentElement.dataset.laolaoMode;
  delete document.documentElement.dataset.themeMode;
});

function setup(
  withKit = true,
  extra: Partial<StudyDeskControllerOptions> = {},
  card: Record<string, unknown> | null = null,
) {
  document.documentElement.dataset.laolaoMode = "learning";
  const gwRequest = vi.fn<StudyDeskRequestFn>((async (method: string) => {
    if (method === "pinkie.learning.ref.resolve") {
      return { cards: [{ ok: true, title: "T", ...card }] };
    }
    if (method === "pinkie.learning.desk.today") {
      return {};
    }
    if (method === "pinkie.learning.desk.clippings") {
      return { clips: [] };
    }
    return {};
  }) as unknown as StudyDeskRequestFn);
  const kit = createDeskKit();
  const desk = createStudyDeskController({
    gwRequest: gwRequest as unknown as StudyDeskRequestFn,
    getSessionKey: () => "agent:learning:main",
    deskKit: withKit ? () => kit : undefined,
    ...extra,
  });
  desk.reconcile();
  return { desk, gwRequest };
}

describe("study-desk handbook wiring", () => {
  function mountDrillControls(startDrill?: () => void) {
    const host = document.createElement("div");
    host.innerHTML = '<section class="h-left"></section>';
    const originalClick = vi.fn();
    for (const label of ["背单词", "笔记回顾"]) {
      const row = document.createElement("button");
      row.className = "q-row";
      const stroke = document.createElement("span");
      stroke.className = "stroke";
      stroke.textContent = label;
      row.append(stroke);
      row.addEventListener("click", () => originalClick(label));
      host.append(row);
    }
    document.body.append(host);
    const handbook = createHandbookController({
      kit: {
        button: (label, click) => createDeskKit().button(label, click),
        note: vi.fn(),
        refChip: vi.fn(),
        stamp: vi.fn(),
        stars: vi.fn(),
      },
      reward: { stampStreak: vi.fn(), starJar: vi.fn(), starsFly: vi.fn() },
      startDrill,
    });
    handbook.mountToday(host, {}, { local: () => ({}), request: vi.fn(), go: vi.fn() });
    return { host, originalClick, handbook };
  }

  it("without startDrill, omits the drill action and keeps both existing row handlers", () => {
    const { host, originalClick, handbook } = mountDrillControls();
    try {
      expect(host.querySelector(".pk-drill-go")).toBeNull();
      host.querySelectorAll<HTMLButtonElement>(".q-row").forEach((row) => row.click());
      expect(originalClick.mock.calls).toEqual([["背单词"], ["笔记回顾"]]);
    } finally {
      handbook.dispose();
    }
  });

  it("with startDrill, routes the mixed action and both due-review rows exactly once", () => {
    const startDrill = vi.fn();
    const { host, originalClick, handbook } = mountDrillControls(startDrill);
    try {
      host.querySelector<HTMLButtonElement>(".pk-drill-go")?.click();
      host.querySelectorAll<HTMLButtonElement>(".q-row").forEach((row) => row.click());
      expect(startDrill.mock.calls).toEqual(
        ["mixed", "vocab", "notes"].map((source) => [
          { source, scope: { kind: "due" }, returnTo: "today", task: source },
        ]),
      );
      expect(originalClick).not.toHaveBeenCalled();
    } finally {
      handbook.dispose();
    }
  });

  it("registers month/clippings/entry and mounts them through go()", async () => {
    const { desk, gwRequest } = setup();
    desk.go("clippings");
    await vi.waitFor(() => {
      expect(gwRequest).toHaveBeenCalledWith(
        "pinkie.learning.desk.clippings.saved",
        expect.objectContaining({ sessionKey: expect.any(String) }),
        expect.anything(),
      );
    });
    desk.go("entry", { ref: "kp:demo" });
    expect(desk.pages().some((p) => p.view === "entry")).toBe(true);
    desk.destroy();
  });

  it("falls back to a connecting hint when deskKit is missing", () => {
    const { desk } = setup(false);
    desk.go("month");
    expect(document.getElementById("pinkie-study-desk")?.textContent).toContain("手账正在连接");
    desk.destroy();
  });

  const labels = () =>
    Array.from(document.querySelectorAll(".pk-entry-actions button")).map((b) => b.textContent);
  const cases: Array<[string, Record<string, unknown>, string, keyof StudyDeskControllerOptions]> =
    [
      ["point", { kind: "point" }, "学这一点", "onOpenLessonPoint"],
      ["wrong", { kind: "wrong" }, "独立重做", "onRetryWrongAttempt"],
      ["lesson", { kind: "lesson", point: { k: "a", i: 1 } }, "回到课程", "onOpenLessonPoint"],
      ["page", { kind: "page", bookId: "b", location: 2 }, "打开这一页", "onOpenLibraryPage"],
      ["mat", { kind: "mat" }, "查找这份讲义", "onOpenMaterials"],
      ["origin", { kind: "x", origin: { messageId: "m" } }, "回到出处", "onRevealOrigin"],
    ];
  for (const [name, card, label, dep] of cases) {
    it(`entry (${name}): hides "${label}" without ${dep}, shows it with`, async () => {
      let s = setup(true, {}, card);
      s.desk.go("entry", { ref: "kp:a.1" });
      await vi.waitFor(() => expect(labels()).toContain("问碧琪"));
      expect(labels()).not.toContain(label);
      s.desk.destroy();
      document.body.innerHTML = "";
      s = setup(true, { [dep]: vi.fn() }, card);
      s.desk.go("entry", { ref: "kp:a.1" });
      await vi.waitFor(() => expect(labels()).toContain(label));
      s.desk.destroy();
    });
  }

  it("entry view title is 手账条目", () => {
    const { desk } = setup();
    desk.go("entry", { ref: "kp:a.1" });
    const titles = Array.from(
      document.querySelectorAll("#pinkie-study-desk [class$='-title']"),
    ).map((n) => n.textContent);
    expect(titles).toContain("手账条目");
    expect(titles).not.toContain("词条");
    desk.destroy();
  });
});
