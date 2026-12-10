import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import { buildMockTodayData, createStudyDeskController } from "./index.ts";

const notesSpy = vi.hoisted(() => ({ mounted: 0, unmounted: 0 }));

// Wrap the real notebook view so the test can count mounts and unmounts.
vi.mock("../study-desk-views/notes.ts", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../study-desk-views/notes.ts")>();
  return {
    ...actual,
    mountNotesView: (root: HTMLElement, ctx: Parameters<typeof actual.mountNotesView>[1]) => {
      const handle = actual.mountNotesView(root, ctx);
      notesSpy.mounted++;
      return {
        ...handle,
        unmount: () => {
          notesSpy.unmounted++;
          handle.unmount();
        },
      };
    },
  };
});

type DeskRequest = NonNullable<
  NonNullable<Parameters<typeof createStudyDeskController>[0]>["gwRequest"]
>;

const here = path.dirname(fileURLToPath(import.meta.url));
const viewsCssPath = path.resolve(here, "../../styles/study-desk-views.css");
const tick = (ms = 0) =>
  new Promise<void>((resolve) => {
    setTimeout(resolve, ms);
  });

function mockGateway() {
  return vi.fn(async (method: string, _params?: Record<string, unknown>) => {
    if (method === "pinkie.learning.desk.today") {
      return buildMockTodayData();
    }
    if (method === "pinkie.learning.focus.status") {
      return { active: false };
    }
    if (method === "pinkie.learning.notes.toc") {
      return { inbox: 1, today: { count: 2 }, resting: 0, mistakes: 0, moved: 0, exams: [] };
    }
    if (method === "pinkie.learning.notes.list") {
      return {
        notes: [
          {
            id: "n1",
            content: "do-while 至少执行一次",
            suggestion: { exam: "other", subject: "C 语言", noteType: "规则" },
          },
        ],
        triage: { state: "idle" },
      };
    }
    return {};
  });
}

function createDesk(gwRequest: ReturnType<typeof mockGateway>) {
  document.documentElement.dataset.laolaoMode = "learning";
  return createStudyDeskController({
    gwRequest: gwRequest as unknown as DeskRequest,
    getSessionKey: () => "agent:learning:main",
    randomId: () => "11111111-1111-4111-8111-111111111111",
  });
}

afterEach(() => {
  document.body.innerHTML = "";
  delete document.documentElement.dataset.pinkieStudyDesk;
  delete document.documentElement.dataset.laolaoMode;
  localStorage.clear();
  notesSpy.mounted = 0;
  notesSpy.unmounted = 0;
});

describe("K6 study-desk notes wiring", () => {
  it("registers the notes view and mounts it through the desk gateway", async () => {
    const gwRequest = mockGateway();
    const desk = createDesk(gwRequest);
    desk.reconcile();
    expect(document.querySelector('#pinkie-study-desk [data-go="notes"]')).not.toBeNull();
    // Lazy: nothing is mounted until the notebook page is opened.
    expect(notesSpy.mounted).toBe(0);

    desk.go("notes");
    await tick(10);

    const view = document.querySelector<HTMLElement>('#pinkie-study-desk .view[data-view="notes"]');
    expect(view?.classList.contains("pinkie-desk-notes")).toBe(true);
    expect(view?.querySelector(".n-irow")?.getAttribute("data-note-id")).toBe("n1");
    expect(desk.pages()[0]?.view).toBe("notes");
    const list = gwRequest.mock.calls.find(([method]) => method === "pinkie.learning.notes.list");
    expect(list?.[1]).toMatchObject({ sessionKey: "agent:learning:notes-library", inbox: true });
    expect(notesSpy.mounted).toBe(1);

    desk.destroy();
    expect(notesSpy.unmounted).toBe(1);
    expect(document.getElementById("pinkie-study-desk")).toBeNull();
  });

  it("passes the go() route into the notebook and disposes on destroy", async () => {
    const gwRequest = mockGateway();
    const desk = createDesk(gwRequest);
    desk.reconcile();
    desk.go("notes", { view: "mistakes" });
    await tick(10);

    const list = gwRequest.mock.calls.find(([method]) => method === "pinkie.learning.notes.list");
    expect(list?.[1]).toMatchObject({ view: "mistakes" });

    desk.go("today");
    expect(notesSpy.unmounted).toBe(1);
    desk.destroy();
    expect(notesSpy.unmounted).toBe(notesSpy.mounted);
  });

  it("keeps the migrated notes CSS free of important overrides and host-context selectors", () => {
    const css = readFileSync(viewsCssPath, "utf8");
    const start = css.indexOf("laolao-study-desk-notes.css ===");
    expect(start).toBeGreaterThan(-1);
    const end = css.indexOf("/* === Migrated", start);
    const block = css.slice(start, end > start ? end : undefined);
    expect(block).toContain("#pinkie-study-desk .pinkie-desk-notes .n-toc");
    expect(block).not.toMatch(/!\s*important/);
    expect(block).not.toMatch(/:host-context\(/);
  });
});
