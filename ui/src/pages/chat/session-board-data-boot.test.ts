/* @vitest-environment jsdom */

// K6 session-board-data boot: native replacement for laolao-session-board-data.js
// (the live window.Pinkie.sessionBoard instance).
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  installSessionBoardData,
  SESSION_BOARD_READY_EVENT,
  type SessionBoardDataHandle,
  type SessionBoardDataTarget,
} from "./session-board-data-boot.ts";
import type { SessionBoardView } from "./session-board-data.ts";

const API = ["view", "subscribe", "start", "stop", "open", "usage"] as const;
const SIDEBAR_KEY = "__laolaoSidebar";
const NATIVE_BRIDGE_KEY = "__pinkieNativeBridge";

const handles: SessionBoardDataHandle[] = [];

function track(handle: SessionBoardDataHandle | null): SessionBoardDataHandle {
  if (!handle) {
    throw new Error("expected installSessionBoardData to install");
  }
  handles.push(handle);
  return handle;
}

// isolate: false — every test frees what it installed, on its own target and on window.
afterEach(() => {
  for (const handle of handles.splice(0)) {
    handle.dispose();
  }
  delete (window as unknown as Record<string, unknown>).Pinkie;
  vi.restoreAllMocks();
});

function makeTarget(extra: Record<string, unknown> = {}) {
  const events = new EventTarget();
  const ready: unknown[] = [];
  events.addEventListener(SESSION_BOARD_READY_EVENT, (e) => ready.push((e as CustomEvent).detail));
  const win: SessionBoardDataTarget = {
    addEventListener: events.addEventListener.bind(events),
    removeEventListener: events.removeEventListener.bind(events),
    dispatchEvent: events.dispatchEvent.bind(events),
    ...extra,
  };
  return { win, events, ready };
}

function sidebar(sessions: unknown[]) {
  const calls: Array<{ method: string; params?: unknown; timeoutMs?: number }> = [];
  return {
    calls,
    gwRequest: async (method: string, params?: unknown, timeoutMs?: number) => {
      calls.push({ method, params, timeoutMs });
      if (method === "sessions.list") {
        return { sessions };
      }
      if (method === "sessions.usage") {
        return { cost: 0.42 };
      }
      return { approvals: [] };
    },
  };
}

const running = {
  key: "agent:main:board:run",
  label: "在跑的",
  hasActiveRun: true,
  status: "running",
  updatedAt: Date.now(),
};

describe("installSessionBoardData", () => {
  it("publishes Pinkie.sessionBoard with the injection's interface", () => {
    const { win } = makeTarget();
    const { board } = track(installSessionBoardData(win));
    const pinkie = win.Pinkie as Record<string, unknown>;
    expect(pinkie.sessionBoard).toBe(board);
    for (const name of API) {
      expect(typeof (board as unknown as Record<string, unknown>)[name]).toBe("function");
    }
  });

  it("dispatches pinkie:session-board-ready with the board as detail", () => {
    const { win, ready } = makeTarget();
    const { board } = track(installSessionBoardData(win));
    expect(ready).toEqual([board]);
  });

  it("keeps sibling Pinkie keys and reuses the existing Pinkie object", () => {
    const pinkie: Record<string, unknown> = { domWatch: { poll: () => undefined } };
    const { win } = makeTarget({ Pinkie: pinkie });
    track(installSessionBoardData(win));
    expect(win.Pinkie).toBe(pinkie);
    expect(pinkie.domWatch).toBeDefined();
    expect(pinkie.sessionBoard).toBeDefined();
  });

  it("yields to a legacy Pinkie.sessionBoard and fires no ready event", () => {
    const legacy = { view: () => ({}) };
    const { win, ready } = makeTarget({ Pinkie: { sessionBoard: legacy } });
    expect(installSessionBoardData(win)).toBeNull();
    expect((win.Pinkie as Record<string, unknown>).sessionBoard).toBe(legacy);
    expect(ready).toEqual([]);
  });

  it("is idempotent: a second install yields to the first", () => {
    const { win, ready } = makeTarget();
    const first = track(installSessionBoardData(win));
    expect(installSessionBoardData(win)).toBeNull();
    expect((win.Pinkie as Record<string, unknown>).sessionBoard).toBe(first.board);
    expect(ready).toHaveLength(1);
  });

  it("stays inert when Pinkie is not an object", () => {
    const { win } = makeTarget({ Pinkie: 7 });
    expect(installSessionBoardData(win)).toBeNull();
    expect(win.Pinkie).toBe(7);
  });

  it("view() / subscribe() run end-to-end through __laolaoSidebar.gwRequest", async () => {
    const gw = sidebar([running]);
    const { win } = makeTarget({ __laolaoSidebar: gw });
    const { board } = track(installSessionBoardData(win));
    const seen: SessionBoardView[] = [];
    const off = board.subscribe((v) => seen.push(v));

    const started = await board.start();
    expect(gw.calls.map((c) => c.method)).toEqual(
      expect.arrayContaining(["sessions.list", "exec.approval.list", "plugin.approval.list"]),
    );
    expect(started.running).toBe(1);
    expect(started.rows.map((r) => r.key)).toEqual([running.key]);
    expect(board.view().running).toBe(1);
    expect(seen.at(-1)?.running).toBe(1);

    off();
    const count = seen.length;
    win.dispatchEvent?.(new CustomEvent("pinkie:sidebar-gateway-lost"));
    expect(seen).toHaveLength(count);
    board.stop();
    expect(board.isOpen()).toBe(false);
  });

  it("hears gateway-lost on the window target while open", async () => {
    const { win } = makeTarget({ __laolaoSidebar: sidebar([running]) });
    const { board } = track(installSessionBoardData(win));
    await board.start();
    const seen: SessionBoardView[] = [];
    board.subscribe((v) => seen.push(v));
    win.dispatchEvent?.(new CustomEvent("pinkie:sidebar-gateway-lost"));
    expect(seen).toHaveLength(1);
    expect(seen[0].offline).toBe(true);
  });

  it("reads the gateway lazily: a sidebar that connects later still works", async () => {
    const { win } = makeTarget();
    const { board } = track(installSessionBoardData(win));
    const empty = await board.start();
    expect(empty.rows).toEqual([]);
    board.stop();

    win[SIDEBAR_KEY] = sidebar([running]);
    const live = await board.start();
    expect(live.running).toBe(1);
  });

  it("usage() passes the injection's 15s timeout to the sidebar gateway", async () => {
    const gw = sidebar([]);
    const { win } = makeTarget({ __laolaoSidebar: gw });
    const { board } = track(installSessionBoardData(win));
    await expect(board.usage("agent:main:x")).resolves.toEqual({ cost: 0.42 });
    expect(gw.calls).toEqual([
      { method: "sessions.usage", params: { key: "agent:main:x" }, timeoutMs: 15000 },
    ]);
  });

  it("open() goes through __pinkieNativeBridge read at call time", () => {
    const { win } = makeTarget();
    const { board } = track(installSessionBoardData(win));
    expect(board.open("agent:main:a")).toBeUndefined();
    const openSession = vi.fn(() => "opened");
    win[NATIVE_BRIDGE_KEY] = { openSession };
    expect(board.open("agent:main:a")).toBe("opened");
    expect(openSession).toHaveBeenCalledWith("agent:main:a");
  });

  it("dispose() drops listeners and frees only its own slot", async () => {
    const { win } = makeTarget({ __laolaoSidebar: sidebar([running]) });
    const handle = installSessionBoardData(win);
    if (!handle) {
      throw new Error("expected install");
    }
    await handle.board.start();
    const seen: SessionBoardView[] = [];
    handle.board.subscribe((v) => seen.push(v));
    handle.dispose();
    win.dispatchEvent?.(new CustomEvent("pinkie:sidebar-gateway-lost"));
    expect(seen).toEqual([]);
    expect((win.Pinkie as Record<string, unknown>).sessionBoard).toBeUndefined();

    const other = { view: () => ({}) };
    const second = track(installSessionBoardData(win));
    (win.Pinkie as Record<string, unknown>).sessionBoard = other;
    second.dispose();
    expect((win.Pinkie as Record<string, unknown>).sessionBoard).toBe(other);
  });

  it("installs on the real window by default", () => {
    const ready = vi.fn();
    window.addEventListener(SESSION_BOARD_READY_EVENT, ready);
    try {
      const { board } = track(installSessionBoardData());
      const pinkie = (window as unknown as { Pinkie?: Record<string, unknown> }).Pinkie;
      expect(pinkie?.sessionBoard).toBe(board);
      expect(ready).toHaveBeenCalledTimes(1);
      expect((ready.mock.calls[0][0] as CustomEvent).detail).toBe(board);
    } finally {
      window.removeEventListener(SESSION_BOARD_READY_EVENT, ready);
    }
  });
});
