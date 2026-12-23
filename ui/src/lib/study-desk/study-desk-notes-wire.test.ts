import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { NotesViewContext } from "../study-desk-views/notes.ts";
import { buildMockTodayData, createStudyDeskController } from "./index.ts";

// Shared Vitest workers may have imported the real desk before this file installs the spy.
vi.hoisted(() => vi.resetModules());

const notesSpy = vi.hoisted(() => ({
  mounted: 0,
  unmounted: 0,
  context: vi.fn<(ctx: NotesViewContext) => void>(),
}));

// Wrap the real notebook view so the test can count mounts and unmounts.
vi.mock("../study-desk-views/notes.ts", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../study-desk-views/notes.ts")>();
  return {
    ...actual,
    mountNotesView: (root: HTMLElement, ctx: Parameters<typeof actual.mountNotesView>[1]) => {
      const handle = actual.mountNotesView(root, ctx);
      notesSpy.context(ctx);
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

function createDesk(
  gwRequest: ReturnType<typeof mockGateway>,
  options: NonNullable<Parameters<typeof createStudyDeskController>[0]> = {},
) {
  document.documentElement.dataset.laolaoMode = "learning";
  document.documentElement.setAttribute("data-pinkie-desk-preview", "1");
  return createStudyDeskController({
    ...options,
    gwRequest: gwRequest as unknown as DeskRequest,
    getSessionKey: () => "agent:learning:main",
    randomId: () => "11111111-1111-4111-8111-111111111111",
  });
}

let mountedDesk: ReturnType<typeof createDesk> | undefined;

function mountWithNotesHooks() {
  const done = Promise.resolve();
  const hooks = {
    onQuizNotes: vi.fn<NonNullable<NotesViewContext["quizNotes"]>>(() => done),
    onRetryAttempt: vi.fn<NonNullable<NotesViewContext["retryAttempt"]>>(() => done),
    onAttachCorrection: vi.fn<NonNullable<NotesViewContext["attachCorrection"]>>(),
    onOpenLibrary: vi.fn<NonNullable<NotesViewContext["openLibrary"]>>(() => done),
  };
  const desk = createDesk(mockGateway(), hooks);
  mountedDesk = desk;
  desk.reconcile();
  desk.go("notes");
  const ctx = notesSpy.context.mock.lastCall?.[0];
  if (!ctx) {
    throw new Error("the real Notes view was not mounted");
  }
  return { ctx, hooks, done };
}

afterEach(() => {
  mountedDesk?.destroy();
  mountedDesk = undefined;
  document.body.innerHTML = "";
  delete document.documentElement.dataset.pinkieStudyDesk;
  delete document.documentElement.dataset.laolaoMode;
  document.documentElement.removeAttribute("data-pinkie-desk-preview");
  document.documentElement.removeAttribute("data-pinkie-desk-entry");
  localStorage.clear();
  notesSpy.mounted = 0;
  notesSpy.unmounted = 0;
  notesSpy.context.mockClear();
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

  it("forwards quiz notes from the mounted view and preserves the completion promise", () => {
    const { ctx, hooks, done } = mountWithNotesHooks();
    const notes = [{ id: "note-a" }, { id: "note-b" }];
    expect(ctx.quizNotes?.(notes)).toBe(done);
    expect(hooks.onQuizNotes.mock.calls).toEqual([[notes]]);
  });

  it("forwards a retry attempt from the mounted view and preserves the completion promise", () => {
    const { ctx, hooks, done } = mountWithNotesHooks();
    const attempt = { attemptId: "wrong-17" };
    expect(ctx.retryAttempt?.(attempt)).toBe(done);
    expect(hooks.onRetryAttempt.mock.calls).toEqual([[attempt]]);
  });

  it("forwards the card, attempt ID and false correctness from the mounted view", () => {
    const { ctx, hooks } = mountWithNotesHooks();
    const card = document.createElement("article");
    expect(ctx.attachCorrection?.(card, "wrong-17", false)).toBeUndefined();
    expect(hooks.onAttachCorrection.mock.calls).toEqual([[card, "wrong-17", false]]);
    expect(hooks.onAttachCorrection.mock.calls[0]?.[0]).toBe(card);
  });

  it("forwards the book and quote location from the mounted view and preserves its promise", () => {
    const { ctx, hooks, done } = mountWithNotesHooks();
    const anchor = { location: 83, quote: "seed text" };
    expect(ctx.openLibrary?.("book-12", anchor)).toBe(done);
    expect(hooks.onOpenLibrary.mock.calls).toEqual([["book-12", anchor]]);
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
