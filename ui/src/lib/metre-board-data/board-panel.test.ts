/* @vitest-environment jsdom */
import { afterEach, describe, expect, it, vi } from "vitest";
import { startMetreBoardBoot, type MetreBoardBootTarget } from "../metre-board-boot.ts";
import { createMetreBoard, type MetreBoardApi } from "../metre-board/metre-board.ts";
import { createBoardPanel } from "./board-panel.ts";

const key = "agent:metre:main";
const target = window as unknown as MetreBoardBootTarget;
const sections = ["plan", "sessions", "pending", "timeline", "changes", "runtime", "raw", "memory"];
const view = {
  sessionKey: key,
  overview: { state: "在奏", running: 1, limit: 4 },
  plan: { items: [{ text: "fixture plan", status: "active" }] },
  sessions: [
    {
      key: "child",
      threadId: "child-thread",
      title: "fixture voice",
      engineName: "Codex",
      role: "coder",
      roleSource: "user",
      usage: { total: 1200 },
      external: true,
      status: "running",
      state: "run",
      statusText: "在奏",
      spans: [],
    },
  ],
  pending: [{ title: "fixture cue", text: "confirm", sessionKey: "child" }],
  timeline: [{ kind: "dispatch", text: "fixture bar", at: 1 }],
  changes: [{ title: "fixture change", files: [{ path: "fixture.ts", added: 1, removed: 0 }] }],
  runtime: {},
  raw: [{ event: "fixture log", at: 1, data: {} }],
};
afterEach(() => {
  delete target["__pinkieMetreBoard"];
  delete target["__pinkieMetreBoardData"];
  document.documentElement.removeAttribute("data-laolao-mode");
  document.documentElement.removeAttribute("data-metre-board");
  history.replaceState({}, "", "/");
  document.body.replaceChildren();
});
describe("native Metre board host data", () => {
  function openedPanel(overrides: Partial<Parameters<typeof createBoardPanel>[0]> = {}) {
    document.documentElement.setAttribute("data-laolao-mode", "metre");
    const created = createMetreBoard({ doc: document, win: window });
    created.api.open("sessions");
    const panel = createBoardPanel({
      document,
      host: () => created.api,
      request: vi.fn(async () => ({ ok: true })),
      current: () => true,
      refresh: vi.fn(),
      navigate: vi.fn(),
      openFile: vi.fn(),
      toast: vi.fn(),
      ...overrides,
    });
    return { created, panel };
  }

  it("shows the exact remaining cue time on each repaint without changing owner or expiry", () => {
    const now = new Date(2026, 0, 1, 9, 0).getTime();
    const clock = vi.spyOn(Date, "now").mockReturnValue(now);
    const navigate = vi.fn();
    const { created, panel } = openedPanel({ navigate });
    const childKey = "agent:learning:kid";
    const child = {
      title: "资料摘要",
      text: "想执行：ls",
      kind: "confirm",
      sessionKey: childKey,
      askedAt: now,
      fromChild: true,
      expiresAt: now + 300_000,
    };
    const snapshot = {
      ...view,
      // The countdown describes wall time, not the age of the board data.
      at: now - 60_000,
      pending: [
        {
          title: "Metre",
          text: "问一句",
          kind: "ask_user",
          sessionKey: key,
          askedAt: now,
        },
        child,
        { ...child, title: "expired", expiresAt: now - 1 },
        { ...child, title: "boundary", expiresAt: now },
        { ...child, title: "invalid", expiresAt: Number.NaN },
      ],
    };
    const cues = () =>
      [...document.querySelectorAll<HTMLElement>(".pk-mb-cue small")].map(
        (node) => node.textContent,
      );
    try {
      panel.paint(key, snapshot);
      expect(cues()).toEqual([
        "Metre · 等你回答 · 09:00",
        "来自子会话：资料摘要 · 等你确认 · 09:00 · 还剩 5:00",
        "来自子会话：expired · 等你确认 · 09:00",
        "来自子会话：boundary · 等你确认 · 09:00",
        "来自子会话：invalid · 等你确认 · 09:00",
      ]);
      const go = document.querySelectorAll<HTMLButtonElement>(".pk-mb-cue button");
      go[1].click();
      go[0].click();
      expect(navigate.mock.calls).toEqual([[childKey], [key]]);
      clock.mockReturnValue(now + 60_000);
      panel.paint(key, snapshot);
      expect(cues()[1]).toBe("来自子会话：资料摘要 · 等你确认 · 09:00 · 还剩 4:00");
      clock.mockReturnValue(now + 290_000);
      panel.paint(key, snapshot);
      expect(cues()[1]).toBe("来自子会话：资料摘要 · 等你确认 · 09:00 · 还剩 10 秒");
      clock.mockReturnValue(now + 300_000);
      panel.paint(key, snapshot);
      expect(cues()[1]).toBe("来自子会话：资料摘要 · 等你确认 · 09:00");
      expect(child.expiresAt).toBe(now + 300_000);
    } finally {
      created.dispose();
      clock.mockRestore();
    }
  });

  it("labels the active plan step as idle wait once all voices stop, without mutating the snapshot", () => {
    const { created, panel } = openedPanel();
    const snapshot = {
      ...view,
      overview: { state: "Metre 已收住", parentRunning: false, running: 0, stopped: true },
      plan: {
        items: [
          { text: "step", status: "active" },
          { text: "done", status: "done" },
          { text: "next", status: "pending" },
          { text: "blocked", status: "blocked" },
        ],
      },
      sessions: [{ ...view.sessions[0], status: "done", state: "done" }],
    };
    const steps = () =>
      [...document.querySelectorAll<HTMLElement>(".pk-mb-steps li")].map((row) => [
        row.dataset.state,
        row.querySelector("em")?.textContent,
      ]);
    try {
      panel.paint(key, snapshot);
      expect(steps()).toEqual([
        ["wait", "停在这一步"],
        ["done", "做完"],
        ["wait", ""],
        ["fail", "卡住"],
      ]);
      expect(snapshot.plan.items[0].status).toBe("active");
      // Either the parent or a running child is enough to make the step active.
      panel.paint(key, { ...snapshot, overview: { ...snapshot.overview, parentRunning: true } });
      expect(steps()[0]).toEqual(["run", "进行中"]);
      panel.paint(key, { ...snapshot, overview: { ...snapshot.overview, running: 1 } });
      expect(steps()[0]).toEqual(["run", "进行中"]);
      // Disconnect copy takes precedence over the idle projection.
      panel.paint(key, snapshot, "lost");
      expect(steps()[0]).toEqual(["wait", "断线前在做"]);
    } finally {
      created.dispose();
    }
  });

  function richReadFixture(
    request: (method: string, params?: unknown) => Promise<unknown>,
    { openBeforeBoot = true, session = key } = {},
  ) {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(100_000));
    document.documentElement.setAttribute("data-laolao-mode", "metre");
    history.replaceState({}, "", session ? "?session=" + encodeURIComponent(session) : "/");
    const created = createMetreBoard({ doc: document, win: window });
    target["__pinkieMetreBoard"] = created.api;
    if (openBeforeBoot) {
      created.api.open("sessions");
    }
    const originalRunStatus = target["__pinkieRunStatus"];
    const conn = { online: true };
    target["__pinkieRunStatus"] = { state: { conn } };
    const boot = startMetreBoardBoot(target, { request });
    if (!openBeforeBoot) {
      created.api.open("sessions");
    }
    const board = document.getElementById("pk-metre-board")!;
    const note = () => board.querySelector(".pk-metre-board__notice");
    const stale = () => (target["__pinkieMetreBoardData"] as { stale: boolean }).stale;
    const pause = () => board.querySelector<HTMLButtonElement>("[data-metre-action=pause]")!;
    return {
      boot,
      created,
      conn,
      board,
      note,
      stale,
      pause,
      cleanup() {
        boot?.dispose();
        created.dispose();
        if (originalRunStatus === undefined) {
          delete target["__pinkieRunStatus"];
        } else {
          target["__pinkieRunStatus"] = originalRunStatus;
        }
        vi.useRealTimers();
      },
    };
  }

  it.each([true, false])(
    "shows a live rest/loading state for the first pending read (open before boot = %s)",
    async (openBeforeBoot) => {
      let finish = (_value: unknown) => {};
      const request = vi.fn(async (method: string) =>
        method === "pinkie.metre.board"
          ? new Promise((resolve) => {
              finish = resolve;
            })
          : {},
      );
      const { board, stale, pause, cleanup } = richReadFixture(request, { openBeforeBoot });
      try {
        await vi.advanceTimersByTimeAsync(0);
        expect(board.querySelector('[data-metre-stat="state"]')?.textContent).toBe("正在读取");
        expect(board.querySelector(".pk-metre-board__notice")).toBeNull();
        expect(stale()).toBe(false);
        expect(pause().disabled).toBe(true);
        for (const id of sections) {
          const card = board.querySelector<HTMLElement>("#pk-metre-board-" + id)!;
          expect(card.dataset.metreState).toBe("live");
          expect(card.querySelector(".pk-metre-board__body .pk-mb-rest")).not.toBeNull();
          expect(card.querySelector(".pk-metre-board__body .pk-mb-empty span")?.textContent).toBe(
            "正在读取…",
          );
        }
        expect(board.querySelector<HTMLElement>("#pk-metre-board-all")?.dataset.metreState).toBe(
          "placeholder",
        );
        expect(
          request.mock.calls.filter(([method]) => method === "pinkie.metre.board"),
        ).toHaveLength(1);
        finish(view);
        await vi.advanceTimersByTimeAsync(0);
        expect(board.querySelector('[data-metre-stat="state"]')?.textContent).toBe("在奏");
        expect(board.querySelector(".pk-mb-score__row")?.textContent).toContain("fixture voice");
      } finally {
        finish(view);
        cleanup();
      }
    },
  );

  it("uses the separate no-session memory label without requesting board data", async () => {
    const request = vi.fn(async (_method: string, _params?: unknown) => ({}));
    const { board, pause, cleanup } = richReadFixture(request, { session: "" });
    try {
      await vi.advanceTimersByTimeAsync(0);
      expect(board.querySelector('[data-metre-stat="state"]')?.textContent).toBe("还没起拍");
      expect(pause().disabled).toBe(true);
      for (const id of sections) {
        const card = board.querySelector<HTMLElement>("#pk-metre-board-" + id)!;
        expect(card.dataset.metreState).toBe("live");
        expect(card.querySelector(".pk-metre-board__body .pk-mb-empty span")?.textContent).toBe(
          id === "memory" ? "先打开 Metre 会话" : "先在首页发一句话",
        );
      }
      expect(request).not.toHaveBeenCalledWith("pinkie.metre.board", expect.anything());
    } finally {
      cleanup();
    }
  });

  it("keeps the accepted snapshot when reopening, including stale state until recovery", async () => {
    let hold = false;
    let finish = (_value: unknown) => {};
    const request = vi.fn(async (method: string) =>
      method === "pinkie.metre.board"
        ? hold
          ? new Promise((resolve) => {
              finish = resolve;
            })
          : view
        : {},
    );
    const { created, board, conn, stale, note, cleanup } = richReadFixture(request);
    document.documentElement.setAttribute("data-pinkie-reduce-motion", "");
    try {
      await vi.advanceTimersByTimeAsync(0);
      expect(board.querySelector(".pk-mb-score__row")).not.toBeNull();
      created.api.close();
      hold = true;
      created.api.open("sessions");
      await vi.advanceTimersByTimeAsync(0);
      expect(board.querySelector('[data-metre-stat="state"]')?.textContent).toBe("在奏");
      expect(board.querySelector(".pk-mb-score__row")?.textContent).toContain("fixture voice");
      finish(view);
      await vi.advanceTimersByTimeAsync(0);
      conn.online = false;
      window.dispatchEvent(new Event("pinkie:run-view"));
      expect(stale()).toBe(true);
      expect(note()?.querySelector("b")?.textContent).toBe("断线");
      created.api.close();
      created.api.open("sessions");
      await vi.advanceTimersByTimeAsync(0);
      expect(stale()).toBe(true);
      expect(note()?.querySelector("b")?.textContent).toBe("断线");
      expect(board.querySelector(".pk-mb-score__row")?.textContent).toContain("fixture voice");
      conn.online = true;
      finish(view);
      await vi.advanceTimersByTimeAsync(0);
      expect(stale()).toBe(false);
      expect(note()).toBeNull();
    } finally {
      finish(view);
      document.documentElement.removeAttribute("data-pinkie-reduce-motion");
      cleanup();
    }
  });

  it("shows a slow notice at eight seconds, updates it at five-second intervals, and clears it on accepted rich data", async () => {
    let hold = false;
    let finish = (_value: unknown) => {};
    const request = vi.fn(async (method: string) => {
      if (method === "pinkie.metre.board") {
        return hold
          ? new Promise((resolve) => {
              finish = resolve;
            })
          : view;
      }
      // The compact snapshot is a separate read: an error there must not mark a
      // valid rich board stale, including while the rich read is pending.
      if (method === "metre.board.snapshot") {
        throw new Error("fixture compact snapshot failure");
      }
      return {};
    });
    const { boot, board, note, stale, pause, cleanup } = richReadFixture(request);
    try {
      await vi.advanceTimersByTimeAsync(0);
      expect(board.querySelector(".pk-mb-score__row")?.textContent).toContain("fixture voice");
      expect(stale()).toBe(false);
      expect(note()).toBeNull();
      await vi.advanceTimersByTimeAsync(2000);
      hold = true;
      const pending = boot?.refresh();
      await vi.advanceTimersByTimeAsync(7999);
      expect(note()).toBeNull();
      await vi.advanceTimersByTimeAsync(1);
      expect(note()?.textContent).toBe("回得慢后端还没回（已等 8 秒）。下面是 10 秒前读到的数据。");
      expect(note()?.getAttribute("role")).toBe("status");
      expect(note()?.querySelector("b")?.textContent).toBe("回得慢");
      expect(board.classList.contains("is-stale")).toBe(false);
      expect(stale()).toBe(false);
      expect(pause().disabled).toBe(false);
      // A thread activity repaint should not dismiss the live slow-read note.
      window.dispatchEvent(new Event("pinkie:thread-events-updated"));
      expect(note()?.textContent).toContain("已等 8 秒");
      await vi.advanceTimersByTimeAsync(5000);
      expect(note()?.textContent).toBe(
        "回得慢后端还没回（已等 13 秒）。下面是 15 秒前读到的数据。",
      );
      expect(board.querySelectorAll(".pk-metre-board__notice")).toHaveLength(1);
      finish(view);
      await pending;
      expect(stale()).toBe(false);
      expect(note()).toBeNull();
      await vi.advanceTimersByTimeAsync(5000);
      expect(note()).toBeNull();
      expect(request.mock.calls.filter(([method]) => method === "pinkie.metre.board")).toHaveLength(
        2,
      );
    } finally {
      finish(view);
      cleanup();
    }
  });

  it("omits the last-read age before the first response, replaces slow copy on disconnect, and never revives it", async () => {
    let finish = (_value: unknown) => {};
    const request = vi.fn(async (method: string) =>
      method === "pinkie.metre.board"
        ? new Promise((resolve) => {
            finish = resolve;
          })
        : {},
    );
    const { conn, board, note, stale, pause, cleanup } = richReadFixture(request);
    try {
      await vi.advanceTimersByTimeAsync(0);
      await vi.advanceTimersByTimeAsync(8000);
      expect(note()?.textContent).toBe("回得慢后端还没回（已等 8 秒）。");
      expect(stale()).toBe(false);
      expect(board.classList.contains("is-stale")).toBe(false);
      conn.online = false;
      window.dispatchEvent(new Event("pinkie:run-view"));
      expect(note()?.querySelector("b")?.textContent).toBe("断线");
      expect(stale()).toBe(true);
      expect(pause().disabled).toBe(true);
      await vi.advanceTimersByTimeAsync(5000);
      expect(note()?.querySelector("b")?.textContent).toBe("断线");
    } finally {
      finish(view);
      cleanup();
    }
  });

  it("replaces a slow read with the 45-second timeout and keeps the previous snapshot visible", async () => {
    let hold = false;
    let finish = (_value: unknown) => {};
    const request = vi.fn(async (method: string) =>
      method === "pinkie.metre.board"
        ? hold
          ? new Promise((resolve) => {
              finish = resolve;
            })
          : view
        : {},
    );
    const { boot, board, note, stale, pause, cleanup } = richReadFixture(request);
    try {
      await vi.advanceTimersByTimeAsync(0);
      hold = true;
      const pending = boot?.refresh();
      await vi.advanceTimersByTimeAsync(8000);
      expect(note()?.querySelector("b")?.textContent).toBe("回得慢");
      expect(stale()).toBe(false);
      await vi.advanceTimersByTimeAsync(37_000);
      await pending;
      expect(note()?.querySelector("b")?.textContent).toBe("没回话");
      expect(note()?.textContent).toContain("后端 45 秒没有回话");
      expect(stale()).toBe(true);
      expect(board.classList.contains("is-stale")).toBe(true);
      expect(pause().disabled).toBe(true);
      expect(board.querySelector("#pk-metre-board-sessions")?.textContent).toContain(
        "fixture voice",
      );
      await vi.advanceTimersByTimeAsync(5000);
      expect(note()?.querySelector("b")?.textContent).toBe("没回话");
    } finally {
      finish(view);
      cleanup();
    }
  });

  it("retains compact stale/error when the rich board has never opened", async () => {
    document.documentElement.setAttribute("data-laolao-mode", "metre");
    const created = createMetreBoard({ doc: document, win: window });
    target["__pinkieMetreBoard"] = created.api;
    const request = vi.fn(async () => {
      throw new Error("fixture compact snapshot error");
    });
    const boot = startMetreBoardBoot(target, { request });
    try {
      expect(created.api.isOpen).toBe(false);
      await boot?.client.fetchSnapshot();
      expect(boot?.client.getViewState().status).toBe("error");
      expect((target["__pinkieMetreBoardData"] as { stale: boolean }).stale).toBe(true);
    } finally {
      boot?.dispose();
      created.dispose();
    }
  });

  it("keeps accepted rich bridge data stale after disconnecting from a closed board until the next successful read", async () => {
    document.documentElement.setAttribute("data-laolao-mode", "metre");
    document.documentElement.setAttribute("data-pinkie-reduce-motion", "");
    history.replaceState({}, "", "?session=" + encodeURIComponent(key));
    const created = createMetreBoard({ doc: document, win: window });
    target["__pinkieMetreBoard"] = created.api;
    created.api.open("sessions");
    const client = {
      request: vi.fn(async (method: string) => (method === "pinkie.metre.board" ? view : {})),
    };
    const boot = startMetreBoardBoot(target, client);
    const stale = () => (target["__pinkieMetreBoardData"] as { stale: boolean }).stale;
    const data = () => (target["__pinkieMetreBoardData"] as { data: unknown }).data;
    try {
      await boot?.refresh();
      expect(data()).toEqual(view);
      expect(stale()).toBe(false);
      created.api.close();
      expect(created.api.isOpen).toBe(false);
      boot?.setClient(null);
      expect(stale()).toBe(true);
      expect(data()).toEqual(view);
      boot?.setClient(client);
      expect(stale()).toBe(true);
      created.api.open("sessions");
      await boot?.refresh();
      expect(stale()).toBe(false);
      expect(data()).toEqual(view);
    } finally {
      boot?.dispose();
      created.dispose();
      document.documentElement.removeAttribute("data-pinkie-reduce-motion");
    }
  });

  it("fences old slow timers and late responses after selecting another session, closing or disposing the board", async () => {
    const completions: Array<(value: unknown) => void> = [];
    const request = vi.fn(async (method: string) =>
      method === "pinkie.metre.board"
        ? new Promise((resolve) => {
            completions.push(resolve);
          })
        : {},
    );
    const { boot, note, stale, cleanup } = richReadFixture(request);
    try {
      await vi.advanceTimersByTimeAsync(0);
      await vi.advanceTimersByTimeAsync(8000);
      expect(note()?.textContent).toContain("回得慢");
      history.replaceState({}, "", "?session=agent%3Ametre%3Aother");
      window.dispatchEvent(new Event("pinkie:session-selected"));
      expect(note()).toBeNull();
      await vi.advanceTimersByTimeAsync(0);
      expect(completions).toHaveLength(2);
      await vi.advanceTimersByTimeAsync(3000);
      completions[0](view);
      await vi.advanceTimersByTimeAsync(5000);
      expect(note()?.textContent).toBe("回得慢后端还没回（已等 8 秒）。");
      expect(stale()).toBe(false);
      window.dispatchEvent(new Event("pinkie:metre-board-closed"));
      expect(note()).toBeNull();
      await vi.advanceTimersByTimeAsync(6000);
      expect(note()).toBeNull();
      const next = boot?.refresh();
      await vi.advanceTimersByTimeAsync(8000);
      expect(note()?.textContent).toContain("回得慢");
      boot?.dispose();
      expect(note()).toBeNull();
      await vi.advanceTimersByTimeAsync(6000);
      expect(note()).toBeNull();
      for (const complete of completions) {
        complete(view);
      }
      await next;
    } finally {
      for (const complete of completions) {
        complete(view);
      }
      cleanup();
    }
  });

  it("marks only running voices quiet after 90 seconds and reports the inactive parent", () => {
    const { created, panel } = openedPanel();
    const at = 1_000_000;
    const snapshot = {
      ...view,
      at,
      overview: {
        ...view.overview,
        state: "Metre 在做",
        parentRunning: true,
        parentLastActiveAt: at - 90_000,
      },
      sessions: [
        { ...view.sessions[0], startedAt: at - 180_000, lastActiveAt: at - 90_000, doing: "编译" },
        {
          ...view.sessions[0],
          key: "finished",
          status: "done",
          state: "done",
          statusText: "奏完",
          lastActiveAt: at - 120_000,
        },
      ],
    };
    const voice = () => document.querySelector(".pk-mb-score__row")!;
    const chip = () => voice().querySelector(".pk-mb-chip")!;
    const stat = () => document.querySelector('[data-metre-stat="state"]')!.textContent;
    try {
      panel.paint(key, snapshot);
      expect(chip().textContent).toBe("在奏");
      expect(stat()).toBe("Metre 在做");
      panel.paint(key, {
        ...snapshot,
        overview: { ...snapshot.overview, parentLastActiveAt: at - 120_000 },
        sessions: [{ ...snapshot.sessions[0], lastActiveAt: at - 120_000 }, snapshot.sessions[1]],
      });
      expect(chip().textContent).toBe("没动静");
      expect(chip().getAttribute("data-state")).toBe("wait");
      expect(voice().querySelector(".pk-mb-fail")?.textContent).toBe(
        "2:00 没有动静：可能在重试或卡住，可以打开看看或停掉",
      );
      expect(voice().textContent).not.toContain("在编译");
      expect(stat()).toBe("Metre 2:00没动静");
      expect(document.querySelectorAll(".pk-mb-chip")[1].textContent).toBe("奏完");
      panel.paint(key, snapshot, "lost");
      expect(chip().textContent).toBe("断线前在奏");
      expect(stat()).toBe("连接断了");
    } finally {
      created.dispose();
    }
  });

  it("animates only new or moved voices, the now line and timeline entries on same-session refresh", () => {
    const { created, panel } = openedPanel();
    const at = 1_000_000;
    const voice = {
      ...view.sessions[0],
      startedAt: at - 30_000,
      lastActiveAt: at,
      spans: [
        { from: at - 30_000, to: at - 25_000, kind: "run" },
        { from: at - 24_000, to: at - 4_000, kind: "run" },
      ],
    };
    const initial = { ...view, at, sessions: [voice] };
    const next = {
      ...initial,
      at: at + 10_000,
      sessions: [
        { ...voice, spans: [voice.spans[0], { from: at - 18_000, to: at - 3_000, kind: "run" }] },
        {
          ...voice,
          key: "new",
          title: "new voice",
          spans: [{ from: at - 10_000, to: at, kind: "wait" }],
        },
      ],
      timeline: [...view.timeline, { at, kind: "dispatch", text: "new bar" }],
    };
    const rows = () => [...document.querySelectorAll<HTMLElement>(".pk-mb-score__row")];
    const events = () => [...document.querySelectorAll(".pk-mb-events li")];
    const motion = () =>
      document.querySelectorAll("#pk-metre-board .is-new, #pk-metre-board .is-moving");
    try {
      panel.paint(key, initial);
      expect(motion()).toHaveLength(0);
      panel.paint(key, next);
      expect(rows().map((row) => row.classList.contains("is-new"))).toEqual([false, true]);
      const firstSpan = rows()[0].querySelector<HTMLElement>(".pk-mb-score__track i:nth-child(2)")!;
      expect(firstSpan.classList.contains("is-moving")).toBe(true);
      expect(firstSpan.style.getPropertyValue("--mb-dx")).toBe("-40.00%");
      expect(firstSpan.style.getPropertyValue("--mb-s")).toBe("1.3333");
      const newSpan = rows()[1].querySelector<HTMLElement>(".pk-mb-score__track i")!;
      expect(newSpan.style.getPropertyValue("--mb-s")).toBe("0.0000");
      const now = document.querySelector<HTMLElement>(".pk-mb-score__now")!;
      expect(now.classList.contains("is-moving")).toBe(true);
      expect(now.style.getPropertyValue("--mb-dx")).toBe("-16.67%");
      expect(events().map((event) => event.classList.contains("is-new"))).toEqual([false, true]);
      panel.paint(key, next);
      expect(motion()).toHaveLength(0);
      panel.reset();
      panel.paint("agent:metre:other", initial);
      expect(motion()).toHaveLength(0);
    } finally {
      created.dispose();
    }
  });

  it.each([
    {
      action: "pause",
      method: "pinkie.metre.pause",
      label: "暂停中…",
      params: { key, paused: true },
      timeout: 8000,
      overview: {},
      idle: "暂停分谱",
    },
    {
      action: "pause",
      method: "pinkie.metre.pause",
      label: "继续中…",
      params: { key, paused: false },
      timeout: 8000,
      overview: { paused: true },
      idle: "继续分谱",
    },
    {
      action: "stop",
      method: "pinkie.metre.stopAll",
      label: "收住中…",
      params: { key },
      timeout: 20000,
      overview: {},
      idle: "全体收住",
    },
    {
      action: "stop",
      method: "pinkie.metre.resume",
      label: "恢复中…",
      params: { sessionKey: key },
      timeout: 12000,
      overview: { stopped: true },
      idle: "接着奏",
    },
  ])(
    "preserves $label on repaint, reports a failure and allows retry",
    async ({ action, method, label, params, timeout, overview, idle }) => {
      let finish!: (value: unknown) => void;
      const request = vi.fn(
        () =>
          new Promise((resolve) => {
            finish = resolve;
          }),
      );
      const toast = vi.fn();
      const snapshot = { ...view, overview: { ...view.overview, ...overview } };
      let repaint = () => {};
      const refresh = vi.fn(() => repaint());
      const { created, panel } = openedPanel({ request, toast, refresh });
      repaint = () => panel.paint(key, snapshot);
      const btn = () =>
        document.querySelector<HTMLButtonElement>(`[data-metre-action="${action}"]`)!;
      const state = () => [btn().textContent, btn().getAttribute("aria-busy"), btn().disabled];
      try {
        repaint();
        expect(state()).toEqual([idle, null, false]);
        btn().click();
        expect(request).toHaveBeenCalledExactlyOnceWith(method, params, timeout);
        expect(state()).toEqual([label, "true", true]);
        repaint();
        expect(state()).toEqual([label, "true", true]);
        btn().click();
        btn().dispatchEvent(new MouseEvent("click", { bubbles: true }));
        expect(request).toHaveBeenCalledTimes(1);
        finish({ ok: false, error: "稍后再试" });
        await vi.waitFor(() => expect(state()).toEqual([idle, null, false]));
        expect(toast).toHaveBeenCalledExactlyOnceWith("稍后再试");
        expect(refresh).toHaveBeenCalledTimes(1);
        btn().click();
        expect(request).toHaveBeenCalledTimes(2);
        finish({ ok: true });
        await vi.waitFor(() => expect(state()).toEqual([idle, null, false]));
        expect(refresh).toHaveBeenCalledTimes(2);
      } finally {
        created.dispose();
      }
    },
  );

  it("fences an old pending action without unlocking a new action after session reset", async () => {
    const resolvers: Array<(value: unknown) => void> = [];
    const request = vi.fn(
      () =>
        new Promise((resolve) => {
          resolvers.push(resolve);
        }),
    );
    const refresh = vi.fn();
    const toast = vi.fn();
    const { created, panel } = openedPanel({ request, refresh, toast });
    const btn = () => document.querySelector<HTMLButtonElement>("[data-metre-action=pause]")!;
    try {
      panel.paint(key, view);
      btn().click();
      panel.reset();
      panel.paint(key, view);
      btn().click();
      expect(request).toHaveBeenCalledTimes(2);
      resolvers[0]({ ok: false, error: "old" });
      await Promise.resolve();
      await Promise.resolve();
      panel.paint(key, view);
      expect(btn().getAttribute("aria-busy")).toBe("true");
      expect(btn().disabled).toBe(true);
      expect(toast).not.toHaveBeenCalled();
      expect(refresh).not.toHaveBeenCalled();
      resolvers[1]({ ok: true });
      await vi.waitFor(() => expect(refresh).toHaveBeenCalledTimes(1));
    } finally {
      created.dispose();
    }
  });

  it("fills all eight data sections from the real Product RPC contract and preserves the engine name", async () => {
    document.documentElement.setAttribute("data-laolao-mode", "metre");
    document.documentElement.setAttribute("data-metre-board", "sessions");
    history.replaceState({}, "", "?session=" + encodeURIComponent(key));
    const slots = new Map<string, Node>();
    const api: Partial<MetreBoardApi> = {
      isOpen: true,
      fill: (id, node) => {
        if (node) {
          slots.set(id, node);
        }
        return true;
      },
      setStat: () => true,
      enableActions: vi.fn(),
      keepPlace: (fn) => fn(),
    };
    target["__pinkieMetreBoard"] = api;
    const request = vi.fn(async (method: string) => {
      if (method === "pinkie.metre.board") {
        return view;
      }
      if (method === "pinkie.metre.memory") {
        return { items: [], count: 0, byCategory: {} };
      }
      if (method === "pinkie.fs.stat") {
        return { stats: [] };
      }
      return null;
    });
    const boot = startMetreBoardBoot(target, { request });
    try {
      await boot?.refresh();
      expect(request).toHaveBeenCalledWith("pinkie.metre.board", { sessionKey: key });
      expect([...slots.keys()].toSorted()).toEqual([...sections].toSorted());
      expect(slots.get("sessions")?.textContent).toContain("fixture voice");
      expect(slots.get("changes")?.textContent).toContain("fixture.ts");
      expect(
        (slots.get("sessions") as HTMLElement).querySelector("small.pk-mb-role-label")?.textContent,
      ).toBe("coder自定义");
      expect(slots.get("sessions")?.textContent).toContain("用量 1.2k");
      expect(
        (slots.get("sessions") as HTMLElement)
          .querySelector(".pk-mb-score__now")
          ?.getAttribute("aria-hidden"),
      ).toBe("true");
      expect(
        (slots.get("changes") as HTMLElement).querySelector(".pk-mb-file")?.getAttribute("title"),
      ).toBe("在工作台里打开：fixture.ts");
      expect(
        (slots.get("raw") as HTMLElement).querySelector(".pk-mb-log span b")?.textContent,
      ).toBe("fixture log");
      expect(
        (target["__pinkieMetreBoardData"] as { data?: { sessions?: unknown[] } }).data?.sessions,
      ).toEqual(expect.arrayContaining([expect.objectContaining({ engineName: "Codex" })]));
      const stop = [...(slots.get("sessions") as HTMLElement).querySelectorAll("button")].find(
        (button) => button.textContent === "停止",
      );
      expect(stop).toBeDefined();
      stop?.click();
      expect(request).toHaveBeenCalledWith("pinkie.engines.stop", { threadId: "child-thread" });
    } finally {
      boot?.dispose();
    }
  });
  it.each([undefined, "", "   ", 42])(
    "does not send an external stop until its thread ID is valid (%s)",
    async (threadId) => {
      document.documentElement.setAttribute("data-laolao-mode", "metre");
      const created = createMetreBoard({ doc: document, win: window });
      created.api.open("sessions");
      const request = vi.fn(async () => ({ ok: true }));
      const refresh = vi.fn();
      const panel = createBoardPanel({
        document,
        host: () => created.api,
        request,
        current: () => true,
        refresh,
        navigate: vi.fn(),
        openFile: vi.fn(),
        toast: vi.fn(),
      });
      try {
        panel.paint(key, {
          ...view,
          sessions: [
            { ...view.sessions[0], threadId },
            { ...view.sessions[0], key: "gateway-child", external: false, threadId: undefined },
          ],
        });
        const rows = [...document.querySelectorAll("#pk-metre-board-sessions .pk-mb-score__row")];
        const stop = (row: Element) =>
          [...row.querySelectorAll<HTMLButtonElement>("button")].find(
            (button) => button.textContent === "停止",
          )!;
        const externalStop = stop(rows[0]);
        externalStop.click();
        externalStop.click();
        expect(request).not.toHaveBeenCalled();
        expect(externalStop.disabled).toBe(true);
        expect(refresh).toHaveBeenCalledTimes(1);
        // A gateway child still stops through its session key, not the external endpoint.
        stop(rows[1]).click();
        expect(request).toHaveBeenCalledExactlyOnceWith(
          "chat.abort",
          { sessionKey: "gateway-child", preserveSideRuns: false },
          30000,
        );
      } finally {
        created.dispose();
      }
    },
  );
  it("does not re-read the open board on routine connected run-view updates", async () => {
    vi.useFakeTimers();
    document.documentElement.setAttribute("data-laolao-mode", "metre");
    document.documentElement.setAttribute("data-metre-board", "sessions");
    history.replaceState({}, "", "?session=" + encodeURIComponent(key));
    const api: Partial<MetreBoardApi> = {
      isOpen: true,
      fill: () => true,
      setStat: () => true,
      enableActions: vi.fn(),
      keepPlace: (fn) => fn(),
    };
    target["__pinkieMetreBoard"] = api;
    const request = vi.fn(async (method: string) => {
      if (method === "pinkie.metre.board") {
        return view;
      }
      return {};
    });
    const boot = startMetreBoardBoot(target, { request });
    try {
      await vi.advanceTimersByTimeAsync(0);
      window.dispatchEvent(new Event("pinkie:run-view"));
      await vi.advanceTimersByTimeAsync(600);
      window.dispatchEvent(new Event("pinkie:run-view"));
      await vi.advanceTimersByTimeAsync(600);
      expect(request.mock.calls.filter(([method]) => method === "pinkie.metre.board")).toHaveLength(
        1,
      );
      // Actual gateway activity still refreshes the open board.
      window.dispatchEvent(
        new CustomEvent("pinkie:gateway-event", { detail: { event: "sessions.changed" } }),
      );
      await vi.advanceTimersByTimeAsync(1000);
      expect(request.mock.calls.filter(([method]) => method === "pinkie.metre.board")).toHaveLength(
        2,
      );
    } finally {
      boot?.dispose();
      vi.useRealTimers();
    }
  });

  it("preserves memory coverage, category colours and real empty-rule layout", async () => {
    document.documentElement.setAttribute("data-laolao-mode", "metre");
    document.documentElement.setAttribute("data-metre-board", "memory");
    history.replaceState({}, "", "?session=" + encodeURIComponent(key));
    const slots = new Map<string, Node>();
    const api: Partial<MetreBoardApi> = {
      isOpen: true,
      fill: (id, node) => {
        if (node) {
          slots.set(id, node);
        }
        return true;
      },
      setStat: () => true,
      enableActions: vi.fn(),
      keepPlace: (fn) => fn(),
    };
    target["__pinkieMetreBoard"] = api;
    const request = vi.fn(async (method: string, params?: unknown) => {
      if (method === "pinkie.metre.board") {
        return view;
      }
      if (method === "pinkie.fs.stat") {
        return { stats: [] };
      }
      if ((params as { action?: string })?.action === "stats") {
        return { folder: "/temp/project", byCategory: { structure: 2 } };
      }
      return {
        items: [
          {
            id: "x",
            category: "structure",
            categoryName: "结构",
            text: "example",
            confidenceName: "确认",
          },
        ],
      };
    });
    const boot = startMetreBoardBoot(target, { request });
    try {
      await boot?.refresh();
      const memory = slots.get("memory") as HTMLElement;
      expect(memory.querySelector(".pk-mb-memory__folder small")?.textContent).toBe(
        "2 条 · 了解 1 / 9 类",
      );
      expect(memory.querySelector(".pk-mb-memory__folder svg")).not.toBeNull();
      expect(memory.querySelector(".pk-mb-rules__none")?.textContent).toBe("暂无规则");
      expect(memory.querySelectorAll(".pk-mb-bar i")[1]?.getAttribute("data-v")).toBe("v2");
      expect(memory.querySelectorAll(".pk-mb-bar span")[1]?.getAttribute("title")).toBe(
        "目录和关键文件",
      );
      expect(memory.querySelector(".pk-mb-memory__list b")?.getAttribute("data-v")).toBe("v2");
      expect(memory.querySelector(".pk-mb-memory__list li > span")?.getAttribute("title")).toBe(
        "确认",
      );
    } finally {
      boot?.dispose();
    }
  });

  it.each([
    { action: "pin", pinned: false, label: "钉住", error: "没钉住，再试一次" },
    { action: "pin", pinned: true, label: "取消钉住", error: "没取消钉住，再试一次" },
    { action: "edit", pinned: false, label: "编辑", error: "没保存，再试一次" },
    { action: "delete", pinned: false, label: "删除", error: "没删除，再试一次" },
  ])(
    "shows the exact inline error on failed memory $label",
    async ({ action, pinned, label, error }) => {
      document.documentElement.setAttribute("data-laolao-mode", "metre");
      const created = createMetreBoard({ doc: document, win: window });
      created.api.open("memory");
      const request = vi.fn(async (_method: string, params: Record<string, unknown>) => {
        if (params.action === "stats") {
          return { count: 1, known: 1, byCategory: { structure: 1 } };
        }
        if (params.action === "list") {
          return { items: [{ id: "mem", text: "original", category: "structure", pinned }] };
        }
        return { ok: false };
      });
      const toast = vi.fn();
      const panel = createBoardPanel({
        document,
        host: () => created.api,
        request,
        current: () => true,
        refresh: vi.fn(),
        navigate: vi.fn(),
        openFile: vi.fn(),
        toast,
      });
      try {
        panel.paint(key, view);
        await panel.fillMemory(key);
        const row = document.querySelector(".pk-mb-memory__list li")!;
        const button = [...row.querySelectorAll("button")].find(
          (item) => item.textContent === label,
        )!;
        button.click();
        if (action === "edit") {
          const input = row.querySelector<HTMLInputElement>("input")!;
          input.value = "edited";
          input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
        } else if (action === "delete") {
          expect(button.textContent).toBe("确定删除");
          expect(request.mock.calls.filter(([, p]) => p.action === action)).toHaveLength(0);
          button.click();
        }
        await vi.waitFor(() => {
          const alert = document.querySelectorAll(".pk-mb-memory__side [role=alert]");
          expect(alert).toHaveLength(1);
          expect(alert[0].textContent).toBe(error);
          expect(alert[0].className).toBe("pk-mb-errors");
        });
        expect(request.mock.calls.filter(([, p]) => p.action === action)).toHaveLength(1);
        expect(toast).not.toHaveBeenCalled();
        if (action === "edit") {
          expect(row.querySelector("input")).toBeNull();
          expect(row.querySelector(":scope > span")?.textContent).toBe("original");
        }
        if (action === "delete") {
          expect(button.textContent).toBe("删除");
          expect(button.dataset.sure).not.toBe("1");
        }
      } finally {
        created.dispose();
      }
    },
  );

  it("does not attach a late memory error to a retired board selection", async () => {
    document.documentElement.setAttribute("data-laolao-mode", "metre");
    const created = createMetreBoard({ doc: document, win: window });
    created.api.open("memory");
    let rejectSave: (reason: Error) => void = () => {};
    const pending = new Promise((_resolve, reject) => {
      rejectSave = reject;
    });
    const request = vi.fn(async (_method: string, params: Record<string, unknown>) => {
      if (params.action === "stats") {
        return { count: 1 };
      }
      if (params.action === "list") {
        return { items: [{ id: "mem", text: "original" }] };
      }
      if (!params.action) {
        return { stats: [] };
      }
      return pending;
    });
    const toast = vi.fn();
    const panel = createBoardPanel({
      document,
      host: () => created.api,
      request,
      current: () => true,
      refresh: vi.fn(),
      navigate: vi.fn(),
      openFile: vi.fn(),
      toast,
    });
    try {
      panel.paint(key, view);
      await panel.fillMemory(key);
      const old = document.querySelector(".pk-mb-memory__side")!;
      old.querySelector<HTMLButtonElement>(".pk-mb-memory__acts button")!.click();
      panel.reset();
      panel.paint(key, view);
      await panel.fillMemory(key);
      rejectSave(new Error("late"));
      await Promise.resolve();
      await Promise.resolve();
      expect(old.querySelector("[role=alert]")).toBeNull();
      expect(document.querySelector(".pk-mb-memory__side [role=alert]")).toBeNull();
      expect(toast).not.toHaveBeenCalled();
    } finally {
      created.dispose();
    }
  });

  it("distinguishes a disconnected board from a read error on a connected gateway", async () => {
    document.documentElement.setAttribute("data-laolao-mode", "metre");
    history.replaceState({}, "", "?session=" + encodeURIComponent(key));
    const created = createMetreBoard({ doc: document, win: window });
    target["__pinkieMetreBoard"] = created.api;
    created.api.open("sessions");
    const original = target["__pinkieRunStatus"];
    const conn = { online: true };
    target["__pinkieRunStatus"] = { state: { conn } };
    let fail = false;
    const request = vi.fn(async (method: string) => {
      if (method === "pinkie.metre.board") {
        if (fail) {
          throw new Error("read error");
        }
        return view;
      }
      return {};
    });
    const boot = startMetreBoardBoot(target, { request });
    const board = document.getElementById("pk-metre-board")!;
    const note = () => board.querySelector(".pk-metre-board__notice");
    const state = () => board.querySelector("[data-metre-stat=state]")?.textContent;
    try {
      await boot?.refresh();
      expect(note()).toBeNull();
      expect(state()).toBe("在奏");
      conn.online = false;
      window.dispatchEvent(new Event("pinkie:run-view"));
      expect(board.classList.contains("is-stale")).toBe(true);
      expect(note()?.getAttribute("role")).toBe("status");
      expect(note()?.querySelector("b")?.textContent).toBe("断线");
      expect(note()?.textContent).toContain("连接断了，正在重连");
      expect(state()).toBe("连接断了");
      expect(board.querySelector("#pk-metre-board-sessions")?.textContent).toContain("断线前在奏");
      expect(board.querySelector<HTMLButtonElement>("[data-metre-action=pause]")?.disabled).toBe(
        true,
      );
      conn.online = true;
      await boot?.refresh();
      expect(note()).toBeNull();
      expect(board.classList.contains("is-stale")).toBe(false);
      expect(state()).toBe("在奏");
      fail = true;
      await boot?.refresh();
      expect(board.classList.contains("is-stale")).toBe(true);
      expect(note()?.querySelector("b")?.textContent).toBe("没读到");
      expect(note()?.textContent).toContain("连接是好的，这次没读到总谱的数据，正在重试");
      expect(state()).toBe("没读到");
      expect(board.querySelector("#pk-metre-board-runtime")?.textContent).toContain("网关已连接");
      expect(board.textContent).not.toContain("连接断了");
    } finally {
      boot?.dispose();
      created.dispose();
      target["__pinkieRunStatus"] = original;
    }
  });

  it("keeps first-read failures legible with a status strip and no fictitious data", async () => {
    document.documentElement.setAttribute("data-laolao-mode", "metre");
    history.replaceState({}, "", "?session=" + encodeURIComponent(key));
    const created = createMetreBoard({ doc: document, win: window });
    target["__pinkieMetreBoard"] = created.api;
    created.api.open("sessions");
    const request = vi.fn(async (method: string) => {
      if (method === "pinkie.metre.board") {
        throw new Error("read error");
      }
      return {};
    });
    const boot = startMetreBoardBoot(target, { request });
    try {
      await boot?.refresh();
      const board = document.getElementById("pk-metre-board")!;
      expect(board.classList.contains("is-stale")).toBe(true);
      expect(board.querySelector(".pk-metre-board__notice")?.textContent).toContain("没读到");
      expect(board.querySelector("#pk-metre-board-plan .pk-mb-empty span")?.textContent).toBe(
        "正在读取…",
      );
      expect(
        board.querySelector(".pk-metre-board__body:not(.is-placeholder) > :not(.pk-mb-empty)"),
      ).toBeNull();
      expect(board.querySelector<HTMLButtonElement>("[data-metre-action=pause]")?.disabled).toBe(
        true,
      );
    } finally {
      boot?.dispose();
      created.dispose();
    }
  });

  it("ignores a response from a retired open cycle when the same session is reopened", async () => {
    document.documentElement.setAttribute("data-laolao-mode", "metre");
    document.documentElement.setAttribute("data-metre-board", "sessions");
    history.replaceState({}, "", "?session=" + encodeURIComponent(key));
    const slots = new Map<string, Node>();
    const api: Partial<MetreBoardApi> = {
      isOpen: true,
      fill: (id, node) => {
        if (node) {
          slots.set(id, node);
        }
        return true;
      },
      setStat: () => true,
      enableActions: vi.fn(),
      keepPlace: (fn) => fn(),
    };
    target["__pinkieMetreBoard"] = api;
    let release = (_value: unknown) => {};
    const pending = new Promise((resolve) => {
      release = resolve;
    });
    let reads = 0;
    const request = vi.fn(async (method: string) => {
      if (method === "pinkie.metre.board") {
        reads++;
        return reads === 1 ? pending : view;
      }
      if (method === "pinkie.metre.memory") {
        return { items: [], count: 0, byCategory: {} };
      }
      if (method === "pinkie.fs.stat") {
        return { stats: [] };
      }
      return null;
    });
    const boot = startMetreBoardBoot(target, { request });
    try {
      const old = boot?.refresh();
      document.documentElement.removeAttribute("data-metre-board");
      window.dispatchEvent(new Event("pinkie:metre-board-closed"));
      document.documentElement.setAttribute("data-metre-board", "sessions");
      const reread = boot?.refresh();
      release({ ...view, sessions: [{ ...view.sessions[0], title: "retired" }] });
      await Promise.all([old, reread]);
      expect(reads).toBe(2);
      expect(slots.get("sessions")?.textContent).toContain("fixture voice");
      expect(slots.get("sessions")?.textContent).not.toContain("retired");
    } finally {
      boot?.dispose();
    }
  });
  it("keeps the live raw summary focus and expansion only within the current session", async () => {
    document.documentElement.setAttribute("data-laolao-mode", "metre");
    history.replaceState({}, "", "?session=" + encodeURIComponent(key));
    const created = createMetreBoard({ doc: document, win: window });
    target["__pinkieMetreBoard"] = created.api;
    created.api.open("raw");
    let count = 1;
    const request = vi.fn(async (method: string, params?: unknown) => {
      if (method === "pinkie.metre.board") {
        return {
          ...view,
          sessionKey: (params as { sessionKey?: string } | undefined)?.sessionKey,
          raw: Array.from({ length: count }, () => view.raw[0]),
        };
      }
      if (method === "pinkie.metre.memory") {
        return { items: [], byCategory: {} };
      }
      return { stats: [] };
    });
    const boot = startMetreBoardBoot(target, { request });
    const raw = () => document.querySelector<HTMLDetailsElement>(".pk-mb-raw")!;
    const summary = () => raw().querySelector("summary")!;
    try {
      await boot?.refresh();
      raw().open = true;
      summary().focus();
      expect(document.activeElement).toBe(summary());
      count++;
      await boot?.refresh();
      expect(summary().textContent).toBe("展开 2 条事件");
      expect(raw().open).toBe(true);
      expect(document.activeElement).toBe(summary());
      raw().open = false;
      const close = document.querySelector<HTMLButtonElement>(".pk-metre-board__close")!;
      close.focus();
      count++;
      await boot?.refresh();
      expect(raw().open).toBe(false);
      expect(document.activeElement).toBe(close);
      raw().open = true;
      summary().focus();
      history.replaceState({}, "", "?session=agent%3Ametre%3Aother");
      window.dispatchEvent(new Event("pinkie:session-selected"));
      count++;
      await boot?.refresh();
      expect(raw().open).toBe(false);
      expect(document.activeElement).not.toBe(summary());
    } finally {
      boot?.dispose();
      created.dispose();
    }
  });
  it("mounts the native board DOM, retains a focused voice draft, and retires late actions across selection", async () => {
    document.documentElement.setAttribute("data-laolao-mode", "metre");
    history.replaceState({}, "", "?session=" + encodeURIComponent(key));
    const created = createMetreBoard({ doc: document, win: window });
    target["__pinkieMetreBoard"] = created.api;
    // This is the actual native host, not a synthetic set of panel slots.
    created.api.open("sessions");
    let finish = (_value: unknown) => {};
    const sent = new Promise((resolve) => {
      finish = resolve;
    });
    const request = vi.fn(async (method: string) => {
      if (method === "pinkie.metre.board") {
        return view;
      }
      if (method === "pinkie.engines.say") {
        return sent;
      }
      if (method === "pinkie.metre.memory") {
        return { items: [], byCategory: {} };
      }
      if (method === "pinkie.fs.stat") {
        return { stats: [] };
      }
      return null;
    });
    const boot = startMetreBoardBoot(target, { request });
    try {
      await boot?.refresh();
      const row = document.querySelector<HTMLElement>(
        "#pk-metre-board-sessions .pk-mb-score__row",
      )!;
      expect(row.textContent).toContain("fixture voice");
      row.querySelector<HTMLButtonElement>("[data-mb-message]")!.click();
      const input = row.querySelector<HTMLInputElement>(".pk-mb-msg input")!;
      input.value = "first";
      expect(document.activeElement).toBe(input);
      await boot?.refresh();
      const next = document.querySelector<HTMLInputElement>(
        "#pk-metre-board-sessions .pk-mb-msg input",
      )!;
      expect(next).toBe(input);
      expect(next.value).toBe("first");
      expect(document.activeElement).toBe(next);
      next.form?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
      expect(request).toHaveBeenCalledWith("pinkie.engines.say", {
        sessionKey: "child",
        text: "first",
      });
      history.replaceState({}, "", "?session=agent%3Ametre%3Aother");
      window.dispatchEvent(new Event("pinkie:session-selected"));
      history.replaceState({}, "", "?session=" + encodeURIComponent(key));
      window.dispatchEvent(new Event("pinkie:session-selected"));
      await boot?.refresh();
      document
        .querySelector<HTMLButtonElement>("#pk-metre-board-sessions [data-mb-message]")!
        .click();
      const latest = document.querySelector<HTMLInputElement>(
        "#pk-metre-board-sessions .pk-mb-msg input",
      )!;
      latest.value = "new draft";
      finish({ ok: true });
      await Promise.resolve();
      await Promise.resolve();
      expect(latest.isConnected).toBe(true);
      expect(latest.value).toBe("new draft");
    } finally {
      boot?.dispose();
      created.dispose();
    }
  });
});
