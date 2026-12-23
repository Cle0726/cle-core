import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it, vi } from "vitest";
import type { BoardControllerState, MetreBoardSnapshotView } from "../controllers/board-controller.js";
import type { ThreadRpc } from "../transport/thread-stream-client.js";
import { install, provideShellBoard, scoreDetailsStyles } from "./844-ensemble-board.ts";

const cssSource = readFileSync(
  join(dirname(fileURLToPath(import.meta.url)), "../styles/boot/844-ensemble-board.css"),
  "utf8",
);

function makeRpc(): ThreadRpc {
  return {
    request: vi.fn(async () => ({})),
  };
}

function makeBoardState(overrides: Partial<BoardControllerState> = {}): BoardControllerState {
  return {
    status: "ready",
    messageZh: null,
    snapshot: null,
    lastUpdatedAt: 100,
    onlyPending: false,
    externalOnly: false,
    ...overrides,
  };
}

describe("844-ensemble-board boot", () => {
  it("exports scoreDetailsStyles backed by non-empty 844-ensemble-board.css without !important", () => {
    expect(typeof scoreDetailsStyles.cssText).toBe("string");
    expect(cssSource.trim().length).toBeGreaterThan(0);
    expect(cssSource).not.toContain("!important");
  });

  it("shares the shell board state via provideShellBoard and suppresses it while locked or unregistered", () => {
    const rpc = makeRpc();
    const state = makeBoardState({ lastUpdatedAt: 42 });
    const release = provideShellBoard(rpc, () => state);
    const onChange = vi.fn();
    const handle = install(onChange);

    try {
      expect(handle.getState()).toBeNull();
      expect(handle.getActions()).toBeNull();

      handle.sync({ rpc, sessionKey: "agent:metre:s1", connected: true, locked: false });
      expect(handle.getState()).toBe(state);
      expect(handle.getActions()).not.toBeNull();
      expect(handle.getActions()!.getSnapshot()).toMatchObject({
        parentThreadId: "agent:metre:s1",
        connected: true,
        locked: false,
      });

      // Locking hides the live board state and propagates locked=true to actions.
      handle.sync({ rpc, sessionKey: "agent:metre:s1", connected: true, locked: true });
      expect(handle.getState()).toBeNull();
      expect(handle.getActions()!.getSnapshot().locked).toBe(true);

      // Going offline updates connected=false without tearing down the controller.
      const prevActions = handle.getActions();
      handle.sync({ rpc, sessionKey: "agent:metre:s1", connected: false, locked: false });
      expect(handle.getActions()).toBe(prevActions);
      expect(handle.getActions()!.getSnapshot().connected).toBe(false);
      expect(handle.getState()).toBe(state);
    } finally {
      handle.dispose();
      release();
    }
  });

  it("rebuilds BoardActionsController on session or rpc changes and guards stale provider release", () => {
    const rpcA = makeRpc();
    const rpcB = makeRpc();
    const stateA = makeBoardState({ lastUpdatedAt: 1 });
    const stateA2 = makeBoardState({ lastUpdatedAt: 2 });
    const stateB = makeBoardState({ lastUpdatedAt: 3 });

    const releaseFirst = provideShellBoard(rpcA, () => stateA);
    const releaseSecond = provideShellBoard(rpcA, () => stateA2);
    const releaseB = provideShellBoard(rpcB, () => stateB);

    const onChange = vi.fn();
    const handle = install(onChange);
    try {
      // Stale release of the overwritten provider must not evict the newer provider.
      releaseFirst();
      handle.sync({ rpc: rpcA, sessionKey: "agent:metre:s1", connected: true, locked: false });
      expect(handle.getState()).toBe(stateA2);
      const actions1 = handle.getActions();

      // Switching sessionKey rebuilds BoardActionsController.
      handle.sync({ rpc: rpcA, sessionKey: "agent:metre:s2", connected: true, locked: false });
      const actions2 = handle.getActions();
      expect(actions2).not.toBe(actions1);
      expect(actions2!.getSnapshot().parentThreadId).toBe("agent:metre:s2");

      // Switching rpc picks up the new provider's state.
      handle.sync({ rpc: rpcB, sessionKey: "agent:metre:s2", connected: true, locked: false });
      expect(handle.getState()).toBe(stateB);
      expect(handle.getActions()).not.toBe(actions2);

      // Clearing sessionKey drops actions cleanly.
      handle.sync({ rpc: rpcB, sessionKey: null, connected: true, locked: false });
      expect(handle.getActions()).toBeNull();
      expect(handle.getState()).toBe(stateB);

      // Dispose clears both actions and rpc binding.
      handle.dispose();
      expect(handle.getActions()).toBeNull();
      expect(handle.getState()).toBeNull();
    } finally {
      handle.dispose();
      releaseSecond();
      releaseB();
    }
  });
});

it("prevents retained controls from dispatching after a session or gateway swap and disposal", async () => {
  const rpc = makeRpc();
  const other = makeRpc();
  const handle = install(vi.fn());
  const context = { rpc, sessionKey: "one", connected: true, locked: false };
  handle.sync(context);
  const first = handle.getActions()!;
  handle.sync({ ...context, sessionKey: "two" });
  const second = handle.getActions()!;
  handle.sync({ ...context, sessionKey: "two", rpc: other });
  const last = handle.getActions()!;
  await first.pause();
  await second.stopAll();
  expect(rpc.request).not.toHaveBeenCalled();
  await last.resume();
  handle.dispose();
  await last.stopVoice({ threadId: "voice", external: false });
  expect(other.request).toHaveBeenCalledTimes(1);
});

function familySnapshot(parents: Record<string, string | null>): MetreBoardSnapshotView {
  const usage = { inputTokens: 0, outputTokens: 0, totalTokens: 0, points: 0 };
  return {
    usage,
    generatedAt: 1,
    rawCount: 0,
    lastSequence: 0,
    plan: [],
    pending: [],
    changes: [],
    errors: [],
    measures: [],
    voices: Object.entries(parents).map(([threadId, parentThreadId]) => ({
      threadId,
      parentThreadId,
      title: threadId,
      usage,
      model: null,
      external: false,
      provider: null,
      mark: "done",
      status: null,
      doing: false,
      startedAt: null,
      endedAt: null,
      requestAt: null,
    })),
  };
}

it("prefers the scoped parent over snapshot lineage and keeps pause across sibling selections", async () => {
  const rpc = {
    request: vi.fn(async () => ({ control: { paused: true, pausedAt: 1, lastStop: null } })),
  };
  const state = makeBoardState({ snapshot: familySnapshot({ child: "stale" }) });
  let scope = "root";
  const release = provideShellBoard(
    rpc,
    () => state,
    () => scope,
  );
  const handle = install(vi.fn());
  const context = { rpc, sessionKey: "child", connected: true, locked: false };
  try {
    handle.sync(context);
    const controls = handle.getActions()!;
    await controls.pause();
    expect(rpc.request).toHaveBeenCalledWith("metre.board.pause", { parentThreadId: scope });
    handle.sync({ ...context, sessionKey: "sibling" });
    expect(handle.getActions()).toBe(controls);
    expect(controls.getSnapshot().paused).toBe(true);
    scope = "next-root";
    handle.sync({ ...context, sessionKey: "sibling" });
    expect(handle.getActions()).not.toBe(controls);
    expect(controls.getSnapshot().connected).toBe(false);
    expect(handle.getActions()!.getSnapshot()).toMatchObject({
      parentThreadId: scope,
      paused: false,
    });
  } finally {
    handle.dispose();
    release();
  }
});

it("resolves legacy two-argument provider lineage and falls back to the selection on a cycle or unknown voice", () => {
  const rpc = makeRpc();
  const state = makeBoardState({
    snapshot: familySnapshot({ leaf: "middle", middle: "root", a: "b", b: "a" }),
  });
  const release = provideShellBoard(rpc, () => state);
  const handle = install(vi.fn());
  try {
    for (const [sessionKey, parentThreadId] of [
      ["leaf", "root"],
      ["a", "a"],
      ["other", "other"],
    ] as const) {
      handle.sync({ rpc, sessionKey, connected: true, locked: false });
      expect(handle.getActions()!.getSnapshot().parentThreadId).toBe(parentThreadId);
    }
  } finally {
    handle.dispose();
    release();
  }
});
