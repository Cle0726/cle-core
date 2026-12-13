// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import "../components/ensemble/metre-board-controls";
import "../components/metre-app";
import type { MetreApp, MetreAppModel } from "../components/metre-app";
import { LiveShellFacade } from "../controllers/live-shell-facade.js";
import {
  MetreBoardControls,
  type BoardControlVoice,
} from "../components/ensemble/metre-board-controls";
import {
  BOARD_CONTROL_BUTTON_IDS,
  BOARD_LOCKED_ERROR,
  BOARD_OFFLINE_ERROR,
  BoardActionsController,
  type BoardActionsRpc,
  type BoardActionsState,
  type BoardControlButtonId,
  type BoardControlResult,
} from "../controllers/board-actions-controller";

function makeControlResult(
  overrides: Partial<BoardControlResult["control"]> = {},
): BoardControlResult {
  return {
    changed: true,
    control: { paused: false, pausedAt: null, lastStop: null, ...overrides },
  };
}

function makeRecordingRpc(impl?: (method: string, params?: unknown) => Promise<unknown>): {
  rpc: BoardActionsRpc;
  calls: Array<{ method: string; params: unknown }>;
} {
  const calls: Array<{ method: string; params: unknown }> = [];
  const rpc: BoardActionsRpc = {
    request: async (method: string, params?: unknown) => {
      calls.push({ method, params });
      if (impl) {
        return (await impl(method, params)) as never;
      }
      return undefined as never;
    },
  };
  return { rpc, calls };
}

const mountedEls: MetreBoardControls[] = [];

async function mountControls(options: {
  controller: BoardActionsController;
  voices?: BoardControlVoice[];
}): Promise<MetreBoardControls> {
  const el = document.createElement("metre-board-controls") as MetreBoardControls;
  document.body.appendChild(el);
  el.controller = options.controller;
  el.voices = options.voices ?? [];
  await el.updateComplete;
  mountedEls.push(el);
  return el;
}

function getContractButton(el: MetreBoardControls, id: BoardControlButtonId): HTMLButtonElement {
  const button = el.shadowRoot?.querySelector(`button[data-contract-btn="${id}"]`);
  if (!(button instanceof HTMLButtonElement)) {
    throw new Error(`Expected a <button data-contract-btn="${id}"> in shadowRoot`);
  }
  return button;
}

function getAllContractButtons(el: MetreBoardControls): HTMLButtonElement[] {
  const buttons = el.shadowRoot?.querySelectorAll("button") ?? [];
  return Array.from(buttons) as HTMLButtonElement[];
}

afterEach(() => {
  for (const el of mountedEls.splice(0)) {
    el.remove();
  }
});

const BUILT_IN_VOICE: BoardControlVoice = {
  threadId: "voice-builtin-1",
  title: "Alto",
  external: false,
  running: true,
};

const EXTERNAL_VOICE: BoardControlVoice = {
  threadId: "voice-external-1",
  title: "Soprano",
  external: true,
  running: true,
};

describe("board-button-contract: header control actions", () => {
  const headerContractTable: Array<{
    buttonId: BoardControlButtonId;
    rpcMethod: string;
    controlOverrides: Partial<BoardControlResult["control"]>;
    assertState: (snapshot: BoardActionsState) => void;
  }> = [
    {
      buttonId: "board-pause",
      rpcMethod: "metre.board.pause",
      controlOverrides: { paused: true, pausedAt: 42 },
      assertState: (snapshot) => {
        expect(snapshot.paused).toBe(true);
        expect(snapshot.pausedAt).toBe(42);
      },
    },
    {
      buttonId: "board-stop-all",
      rpcMethod: "metre.board.stopAll",
      controlOverrides: {
        paused: true,
        lastStop: { at: 100, stoppedThreadIds: ["a", "b"], failedThreadIds: [] },
      },
      assertState: (snapshot) => {
        expect(snapshot.paused).toBe(true);
        expect(snapshot.lastStop).toEqual({
          at: 100,
          stoppedThreadIds: ["a", "b"],
          failedThreadIds: [],
        });
      },
    },
    {
      buttonId: "board-resume",
      rpcMethod: "metre.board.resume",
      controlOverrides: { paused: false },
      assertState: (snapshot) => {
        expect(snapshot.paused).toBe(false);
      },
    },
    {
      buttonId: "board-refresh",
      rpcMethod: "metre.board.snapshot",
      controlOverrides: {},
      assertState: (snapshot) => {
        expect(snapshot.busyAction).toBeNull();
        expect(snapshot.inlineError).toBeNull();
      },
    },
  ];

  for (const row of headerContractTable) {
    it(`${row.buttonId} click calls ${row.rpcMethod} with parentThreadId, updates controller state, and updates the UI`, async () => {
      let currentOverrides = row.controlOverrides;
      const { rpc, calls } = makeRecordingRpc(async () => makeControlResult(currentOverrides));
      const controller = new BoardActionsController(rpc, "thread-1");
      const el = await mountControls({ controller });

      if (row.buttonId === "board-resume") {
        // Seed a paused state via a direct call so the resume click's UI
        // transition (aria-pressed true -> false) is actually observable.
        currentOverrides = { paused: true, pausedAt: 7 };
        await controller.pause();
        currentOverrides = row.controlOverrides;
        await el.updateComplete;
      }

      const button = getContractButton(el, row.buttonId);
      button.click();

      await vi.waitFor(() => {
        expect(calls.some((call) => call.method === row.rpcMethod)).toBe(true);
        expect(controller.getSnapshot().busyAction).toBeNull();
      });
      await el.updateComplete;

      const matchingCalls = calls.filter((call) => call.method === row.rpcMethod);
      expect(matchingCalls).toEqual([
        { method: row.rpcMethod, params: { parentThreadId: "thread-1" } },
      ]);

      row.assertState(controller.getSnapshot());

      if (row.buttonId === "board-pause" || row.buttonId === "board-stop-all") {
        expect(getContractButton(el, "board-pause").getAttribute("aria-pressed")).toBe("true");
      }
      if (row.buttonId === "board-resume") {
        expect(getContractButton(el, "board-pause").getAttribute("aria-pressed")).toBe("false");
      }
      if (row.buttonId === "board-refresh") {
        expect(el.shadowRoot?.querySelector(".inline-error")).toBeNull();
      }
    });
  }
});

describe("board-button-contract: voice-open", () => {
  it("voice-open dispatches metre-board-open-voice with the voice's threadId and makes 0 RPC calls", async () => {
    const { rpc, calls } = makeRecordingRpc();
    const controller = new BoardActionsController(rpc, "thread-1");
    const el = await mountControls({ controller, voices: [BUILT_IN_VOICE] });

    let capturedDetail: { threadId: string } | null = null;
    el.addEventListener("metre-board-open-voice", (event) => {
      capturedDetail = (event as CustomEvent<{ threadId: string }>).detail;
    });

    getContractButton(el, "voice-open").click();
    await el.updateComplete;

    expect(calls).toHaveLength(0);
    expect(capturedDetail).toEqual({ threadId: BUILT_IN_VOICE.threadId });
    expect(controller.getSnapshot().busyAction).toBeNull();
  });
});

describe("board-button-contract: voice-stop", () => {
  it.each([BUILT_IN_VOICE, EXTERNAL_VOICE])(
    "removes Stop once $title is no longer running and ignores a click before the rerender",
    async (voice) => {
      const { rpc, calls } = makeRecordingRpc();
      const controller = new BoardActionsController(rpc, "thread-1");
      const el = await mountControls({ controller, voices: [voice] });
      const stop = getContractButton(el, "voice-stop");

      el.voices = [{ ...voice, running: false }];
      // Lit has not committed the new snapshot to the DOM yet.
      stop.click();
      await el.updateComplete;

      expect(calls).toEqual([]);
      expect(el.shadowRoot?.querySelector('[data-contract-btn="voice-stop"]')).toBeNull();
      expect(getContractButton(el, "voice-open").disabled).toBe(false);
      expect(getContractButton(el, "voice-send").disabled).toBe(false);
    },
  );

  it("voice-stop on a built-in voice calls chat.abort with sessionKey and never agents.bridge.stop", async () => {
    const { rpc, calls } = makeRecordingRpc();
    const controller = new BoardActionsController(rpc, "thread-1");
    const el = await mountControls({ controller, voices: [BUILT_IN_VOICE] });

    getContractButton(el, "voice-stop").click();

    await vi.waitFor(() => expect(calls).toHaveLength(1));
    await el.updateComplete;

    expect(calls).toEqual([
      { method: "chat.abort", params: { sessionKey: BUILT_IN_VOICE.threadId } },
    ]);
    expect(calls.some((call) => call.method === "agents.bridge.stop")).toBe(false);
    expect(controller.getSnapshot().busyAction).toBeNull();
    expect(el.shadowRoot?.querySelector(".inline-error")).toBeNull();
  });

  it("voice-stop on an external voice calls agents.bridge.stop with threadId and never chat.abort", async () => {
    const { rpc, calls } = makeRecordingRpc();
    const controller = new BoardActionsController(rpc, "thread-1");
    const el = await mountControls({ controller, voices: [EXTERNAL_VOICE] });

    getContractButton(el, "voice-stop").click();

    await vi.waitFor(() => expect(calls).toHaveLength(1));
    await el.updateComplete;

    expect(calls).toEqual([
      { method: "agents.bridge.stop", params: { threadId: EXTERNAL_VOICE.threadId } },
    ]);
    expect(calls.some((call) => call.method === "chat.abort")).toBe(false);
    expect(controller.getSnapshot().busyAction).toBeNull();
    expect(el.shadowRoot?.querySelector(".inline-error")).toBeNull();
  });
});

describe("board-button-contract: voice-send", () => {
  async function typeDraft(el: MetreBoardControls, threadId: string, text: string): Promise<void> {
    const input = el.shadowRoot?.querySelector(".voice-input");
    if (!(input instanceof HTMLInputElement)) {
      throw new Error("Expected a .voice-input element");
    }
    input.value = text;
    input.dispatchEvent(new Event("input"));
    await el.updateComplete;
    expect(el.draftByThread[threadId]).toBe(text);
  }

  it("voice-send on a built-in voice calls chat.send with sessionKey/message/idempotencyKey", async () => {
    const { rpc, calls } = makeRecordingRpc();
    const controller = new BoardActionsController(rpc, "thread-1");
    const el = await mountControls({ controller, voices: [BUILT_IN_VOICE] });
    await typeDraft(el, BUILT_IN_VOICE.threadId, "hello");

    getContractButton(el, "voice-send").click();

    await vi.waitFor(() => expect(calls).toHaveLength(1));
    await el.updateComplete;

    const [call] = calls;
    if (!call) {
      throw new Error("Expected exactly one RPC call");
    }
    expect(call.method).toBe("chat.send");
    const params = call.params as { sessionKey: string; message: string; idempotencyKey: string };
    expect(params.sessionKey).toBe(BUILT_IN_VOICE.threadId);
    expect(params.message).toBe("hello");
    expect(typeof params.idempotencyKey).toBe("string");
    expect(params.idempotencyKey.length).toBeGreaterThan(0);
    expect(controller.getSnapshot().busyAction).toBeNull();
    expect(el.shadowRoot?.querySelector(".inline-error")).toBeNull();
  });

  it("voice-send on an external voice calls agents.bridge.sendTurn with threadId/text", async () => {
    const { rpc, calls } = makeRecordingRpc();
    const controller = new BoardActionsController(rpc, "thread-1");
    const el = await mountControls({ controller, voices: [EXTERNAL_VOICE] });
    await typeDraft(el, EXTERNAL_VOICE.threadId, "hi there");

    getContractButton(el, "voice-send").click();

    await vi.waitFor(() => expect(calls).toHaveLength(1));
    await el.updateComplete;

    expect(calls).toEqual([
      {
        method: "agents.bridge.sendTurn",
        params: { threadId: EXTERNAL_VOICE.threadId, text: "hi there" },
      },
    ]);
    expect(controller.getSnapshot().busyAction).toBeNull();
    expect(el.shadowRoot?.querySelector(".inline-error")).toBeNull();
  });
});

describe("board-button-contract: offline and locked guard", () => {
  const writeButtonIds: BoardControlButtonId[] = [
    "board-pause",
    "board-stop-all",
    "board-resume",
    "voice-stop",
    "voice-send",
  ];

  it("disables every write button, blocks 0 RPC calls, and shows the offline reason when disconnected", async () => {
    const { rpc, calls } = makeRecordingRpc(async () => makeControlResult());
    const controller = new BoardActionsController(rpc, "thread-1");
    const el = await mountControls({ controller, voices: [BUILT_IN_VOICE] });

    controller.setConnected(false);
    await el.updateComplete;

    for (const buttonId of writeButtonIds) {
      expect(getContractButton(el, buttonId).disabled).toBe(true);
    }

    for (const buttonId of writeButtonIds) {
      getContractButton(el, buttonId).click();
    }
    await el.updateComplete;

    expect(calls).toHaveLength(0);
    expect(el.shadowRoot?.querySelector(".disabled-notice")?.textContent?.trim()).toBe(
      BOARD_OFFLINE_ERROR,
    );
  });

  it("disables every write button, blocks 0 RPC calls, and shows the locked reason when locked", async () => {
    const { rpc, calls } = makeRecordingRpc(async () => makeControlResult());
    const controller = new BoardActionsController(rpc, "thread-1");
    const el = await mountControls({ controller, voices: [BUILT_IN_VOICE] });

    controller.setLocked(true);
    await el.updateComplete;

    for (const buttonId of writeButtonIds) {
      expect(getContractButton(el, buttonId).disabled).toBe(true);
    }

    for (const buttonId of writeButtonIds) {
      getContractButton(el, buttonId).click();
    }
    await el.updateComplete;

    expect(calls).toHaveLength(0);
    expect(el.shadowRoot?.querySelector(".disabled-notice")?.textContent?.trim()).toBe(
      BOARD_LOCKED_ERROR,
    );
  });
});

describe("board-button-contract: RPC failure surfaces an inline alert", () => {
  it("renders role=alert inline error text when the RPC call rejects", async () => {
    const { rpc, calls } = makeRecordingRpc(async () => {
      throw new Error("网关超时");
    });
    const controller = new BoardActionsController(rpc, "thread-1");
    const el = await mountControls({ controller });

    getContractButton(el, "board-pause").click();

    await vi.waitFor(() => {
      expect(calls).toHaveLength(1);
      expect(controller.getSnapshot().busyAction).toBeNull();
    });
    await el.updateComplete;

    const alert = el.shadowRoot?.querySelector('[role="alert"]');
    expect(alert).not.toBeNull();
    expect(alert?.textContent?.trim()).toBe("网关超时");
    expect(controller.getSnapshot().busyAction).toBeNull();
  });
});

describe("board-button-contract: no orphan buttons", () => {
  it("every <button> in metre-board-controls carries a data-contract-btn id present in BOARD_CONTROL_BUTTON_IDS", async () => {
    const { rpc } = makeRecordingRpc();
    const controller = new BoardActionsController(rpc, "thread-1");
    const el = await mountControls({ controller, voices: [BUILT_IN_VOICE, EXTERNAL_VOICE] });

    const buttons = getAllContractButtons(el);
    expect(buttons.length).toBeGreaterThan(0);

    for (const button of buttons) {
      const contractId = button.getAttribute("data-contract-btn");
      expect(contractId).not.toBeNull();
      expect(BOARD_CONTROL_BUTTON_IDS).toContain(contractId);
    }

    const coveredIds = new Set(buttons.map((button) => button.getAttribute("data-contract-btn")));
    for (const id of BOARD_CONTROL_BUTTON_IDS) {
      expect(coveredIds.has(id)).toBe(true);
    }
  });
});

// W-B-WIRE: the rows above prove the standalone component; these prove the
// same contract holds once <metre-board-controls> and the B2-B5 cards are
// mounted inside the real <metre-app> 总谱 pane (reached the way the topbar
// does it, never by poking the component directly).
describe("board-button-contract: wired into metre-app", () => {
  afterEach(() => {
    document.body.innerHTML = "";
  });

  async function openScorePane(model: MetreAppModel): Promise<MetreApp> {
    const app = document.createElement("metre-app") as MetreApp;
    app.model = model;
    document.body.appendChild(app);
    await app.updateComplete;
    app.shadowRoot!.querySelector("metre-topbar")!.dispatchEvent(
      new CustomEvent("metre-topbar-pane-select", {
        detail: { mode: "score" },
        bubbles: true,
        composed: true,
      }),
    );
    await app.updateComplete;
    return app;
  }

  it("uses the facade's raw RPC snapshot, one set of cards and the app-owned pause controller", async () => {
    const now = 10_000;
    const snapshot = {
      generatedAt: now,
      rawCount: 1,
      lastSequence: 1,
      voices: [],
      plan: [{ id: "one", text: "核对接口", state: "active" }],
      pending: [{ id: "wait", threadId: "parent-1", source: "user_question", summary: "先确认字段", createdAt: now }],
      changes: [{ threadId: "parent-1", path: "src/board.ts", added: 2, removed: 1, at: now }],
      measures: [],
      errors: [],
      usage: { inputTokens: 1, outputTokens: 1, totalTokens: 2, points: 0 },
    };
    const { rpc, calls } = makeRecordingRpc(async (method) => {
      if (method === "metre.board.snapshot") {
        return snapshot;
      }
      if (method === "metre.board.pendingCount") {
        return { count: 1 };
      }
      if (method === "metre.board.externalVoices") {
        return { voices: [] };
      }
      if (method === "pinkie.metre.memory") {
        return { ok: true, items: [] };
      }
      if (method === "metre.board.pause") {
        return makeControlResult({ paused: true, pausedAt: 7 });
      }
      return {};
    });
    const facade = new LiveShellFacade({
      rpc,
      connection: { getState: () => "connected", onState: () => () => {} },
    });
    try {
      await facade.refreshBoard();
      expect(facade.getBoardState().snapshot?.plan[0]?.text).toBe("核对接口");
      const app = await openScorePane({
        sessions: [],
        connection: "connected",
        selectedKey: "parent-1",
        rpc,
        // This is the lossy shape bootstrap still supplies for the overview.
        boardSnapshot: { voices: [], pendingCount: 1, loading: false, stale: false },
      });
      const root = app.shadowRoot!;
      const controls = root.querySelector("metre-board-controls") as MetreBoardControls;
      const ensemble = root.querySelector("metre-ensemble-board")!;
      const card = root.querySelector("metre-program-card")!;
      await card.updateComplete;
      expect(card.shadowRoot?.textContent).toContain("核对接口");
      expect(root.querySelectorAll("metre-program-card")).toHaveLength(1);
      expect(ensemble.shadowRoot?.querySelector('[data-section="programme"]')).toBeNull();
      expect(ensemble.shadowRoot?.querySelector(".action-btn--pause")).toBeNull();

      getContractButton(controls, "board-pause").click();
      await vi.waitFor(() => expect(controls.controller?.getSnapshot().paused).toBe(true));
      expect(calls.map((call) => call.method)).toContain("metre.board.pause");

      app.model = { ...app.model, locked: true };
      await app.updateComplete;
      await card.updateComplete;
      expect(card.shadowRoot?.textContent).not.toContain("核对接口");
    } finally {
      facade.dispose();
    }
  });

  it("preserves the existing pending filter and legacy controls for thin-only data", async () => {
    const app = await openScorePane({
      sessions: [],
      connection: "connected",
      selectedKey: null,
      boardSnapshot: { voices: [], pendingCount: 1, loading: false, stale: false },
    });
    const root = app.shadowRoot!;
    const board = root.querySelector("metre-ensemble-board")!;
    await board.updateComplete;
    expect(board.shadowRoot?.querySelector(".pending-badge")?.textContent?.trim()).toBe("待处理 1");
    expect(board.shadowRoot?.querySelector(".refresh-btn")).not.toBeNull();
    expect(root.querySelector("metre-board-controls")).toBeNull();
    expect(root.querySelector("metre-program-card")).toBeNull();
  });

  it("every B2-B5 card shows 正在读取 (never sample data) until a live snapshot arrives", async () => {
    const app = await openScorePane({ sessions: [], connection: "connected", selectedKey: "parent-1" });
    for (const tag of [
      "metre-program-card",
      "metre-waiting-card",
      "metre-measures-patches-card",
      "metre-tuning-rehearsal-card",
    ]) {
      const card = app.shadowRoot!.querySelector(tag) as (HTMLElement & { updateComplete: Promise<unknown> }) | null;
      expect(card, tag).not.toBeNull();
      await card!.updateComplete;
      expect(card!.shadowRoot!.textContent, tag).toContain("正在读取");
    }
  });
});
