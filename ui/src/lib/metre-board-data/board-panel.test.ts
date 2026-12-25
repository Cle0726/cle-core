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
