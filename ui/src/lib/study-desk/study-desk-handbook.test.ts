import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createHandbookController } from "../study-desk-views/handbook.ts";
import { createDeskKit, createStudyDeskController } from "./index.ts";
import type { StudyDeskControllerOptions } from "./study-desk.ts";
import type { StudyDeskRequestFn } from "./types.ts";

afterEach(() => {
  document.body.innerHTML = "";
  // The UI suite runs with isolate: false, so saved desk pages (pinkie-desk-pages:<key>)
  // would otherwise leak into later test files that reuse the same session key.
  localStorage.clear();
  document.documentElement.removeAttribute("data-pinkie-night");
  document.documentElement.removeAttribute("data-pinkie-desk-preview");
  document.documentElement.removeAttribute("data-pinkie-desk-entry");
  delete document.documentElement.dataset.laolaoMode;
  delete document.documentElement.dataset.themeMode;
});

function setup(
  withKit = true,
  extra: Partial<StudyDeskControllerOptions> = {},
  card: Record<string, unknown> | null = null,
) {
  document.documentElement.dataset.laolaoMode = "learning";
  document.documentElement.setAttribute("data-pinkie-desk-preview", "1");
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

  it("today view mounts .desk-date-row in .h-left and hands it to handbook.mountToday", async () => {
    document.documentElement.dataset.laolaoMode = "learning";
    document.documentElement.setAttribute("data-pinkie-desk-preview", "1");
    const gwRequest = vi.fn<StudyDeskRequestFn>((async (method: string) => {
      if (method === "pinkie.learning.desk.today") {
        return {
          date: "2026-12-08",
          almanac: { hour: 14 },
          focus: { title: "今日练习" },
          streak: { current: 3 },
        };
      }
      if (method === "pinkie.learning.desk.month") {
        return {
          month: "2026-12",
          today: "2026-12-08",
          prev: "2026-11",
          next: "2027-01",
          studiedDays: 0,
          days: [],
        };
      }
      if (method === "pinkie.learning.desk.clippings.saved") {
        return { clips: [] };
      }
      return {};
    }) as unknown as StudyDeskRequestFn);
    const kit = createDeskKit();
    const desk = createStudyDeskController({
      gwRequest: gwRequest as unknown as StudyDeskRequestFn,
      getSessionKey: () => "agent:learning:main",
      deskKit: () => kit,
    });
    desk.reconcile();
    const root = () => document.getElementById("pinkie-study-desk");
    desk.go("today");
    await vi.waitFor(() => expect(root()?.querySelector(".home .greet")).not.toBeNull());

    const row = root()?.querySelector(".home > .h-left > .desk-date-row");
    expect(row).not.toBeNull();
    expect(row?.querySelector(".date")?.textContent).toBe("12 月 8 日 · 星期二 · 下午");
    expect(root()?.querySelector(".home > .h-right")).not.toBeNull();
    // handbook.mountToday ran: it marks the today host with the ink class.
    expect(root()?.querySelector(".home")?.classList.contains("pk-ink")).toBe(true);

    const links = row?.querySelectorAll<HTMLButtonElement>(".pk-month-link") ?? [];
    expect(links.length).toBe(1);
    links[0].click();
    await vi.waitFor(() => expect(root()?.querySelector(".pk-month .pk-cal")).not.toBeNull());
    expect(desk.pages().some((p) => p.view === "month")).toBe(true);
    expect(root()?.textContent).not.toContain("手账正在连接");

    desk.go("today");
    await vi.waitFor(() =>
      expect(root()?.querySelector(".desk-date-row .pk-month-link")).not.toBeNull(),
    );
    const clips = [
      ...(root()?.querySelectorAll<HTMLButtonElement>(".desk-date-row button") ?? []),
    ].find((b) => b.textContent === "剪报本");
    expect(clips).toBeDefined();
    clips?.click();
    await vi.waitFor(() => expect(desk.pages().some((p) => p.view === "clippings")).toBe(true));
    await vi.waitFor(() =>
      expect(gwRequest).toHaveBeenCalledWith(
        "pinkie.learning.desk.clippings.saved",
        expect.anything(),
        expect.anything(),
      ),
    );
    desk.destroy();
  });

  it("today view keeps .desk-date-row but adds no handbook links without deskKit", async () => {
    const { desk } = setup(false);
    desk.go("today");
    const root = () => document.getElementById("pinkie-study-desk");
    await vi.waitFor(() => expect(root()?.querySelector(".h-left .desk-date-row")).not.toBeNull());
    expect(root()?.querySelector(".pk-month-link")).toBeNull();
    desk.destroy();
  });

  it("keeps sources free of MutationObserver, !important and :host-context(", () => {
    const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../..");
    const read = (p: string) => readFileSync(path.join(repo, p), "utf8");
    for (const file of [
      "ui/src/lib/study-desk/study-desk.ts",
      "ui/src/lib/study-desk-views/handbook.ts",
    ]) {
      expect(read(file), file).not.toMatch(/new\s+MutationObserver|MutationObserver\s*\(/);
    }
    for (const file of [
      "ui/src/styles/study-desk-core.css",
      "ui/src/styles/study-desk-views.css",
      "tools/pr-shots/n10-handbook.mjs",
    ]) {
      const text = read(file);
      expect(text, file).not.toContain("!important");
      expect(text, file).not.toContain(":host-context(");
    }
    expect(read("tools/pr-shots/n10-handbook.mjs")).not.toContain("process.cwd()");
  });

  it("loads study-desk-views.css exactly once, after study-desk-core.css", () => {
    const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../..");
    const styles = readFileSync(path.join(repo, "ui/src/styles.css"), "utf8");
    // .pk-clip / .pk-clips live in study-desk-views.css: without its import the
    // clippings render as unstyled text. The import sits either in styles.css (after
    // study-desk-core.css) or, per N21 (#583), in a styles/boot/<NNN>-name.css sheet,
    // which boot/registry.ts loads after all of styles.css. Never both.
    const core = styles.indexOf('@import "./styles/study-desk-core.css";');
    expect(core).toBeGreaterThan(-1);
    const inStyles = styles.indexOf('@import "./styles/study-desk-views.css";') > core;
    const bootDir = path.join(repo, "ui/src/styles/boot");
    const bootSheets = existsSync(bootDir)
      ? readdirSync(bootDir).filter(
          (f) =>
            f.endsWith(".css") &&
            readFileSync(path.join(bootDir, f), "utf8").includes(
              '@import "../study-desk-views.css";',
            ),
        )
      : [];
    expect(Number(inStyles) + bootSheets.length).toBe(1);
  });

  it("pads .desk-date-row clear of the floating .desk-page-tools", () => {
    const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../..");
    const core = readFileSync(path.join(repo, "ui/src/styles/study-desk-core.css"), "utf8").replace(
      /\/\*[\s\S]*?\*\//g,
      "",
    );
    const rules = (selector: string) =>
      [...core.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
        .filter((m) => m[1].trim() === selector)
        .map((m) => m[2]);
    const px = (decls: string | undefined, prop: string) =>
      Number(new RegExp(`(?:^|[;\\s])${prop}:\\s*(\\d+)px`).exec(decls ?? "")?.[1] ?? Number.NaN);
    // 剪报本 ends the row; the tools (close button) float over the page's top-right corner.
    const tools = rules("#pinkie-study-desk.pk-ink .desk-page-tools").find((d) =>
      /position:\s*absolute/.test(d),
    );
    const action = rules("#pinkie-study-desk.pk-ink .desk-page-action")[0];
    const row = rules("#pinkie-study-desk.pk-ink .desk-page .desk-date-row")[0];
    const corner = px(tools, "right") + px(action, "width");
    expect(corner).toBeGreaterThan(0);
    expect(px(row, "padding-right")).toBeGreaterThanOrEqual(corner + 8);
  });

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
