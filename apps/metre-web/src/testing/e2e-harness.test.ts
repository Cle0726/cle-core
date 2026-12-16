import { describe, expect, it } from "vitest";
import {
  DualClientConsistencyValidator,
  EXPLICIT_SHORTCUT_LAYER_IDS,
  MetreE2EHarness,
  MockGatewayClient,
  ReconnectReplaySimulator,
  createHarnessShortcutLayer,
  registerAllExplicitLayers,
} from "./e2e-harness.ts";
import { ShortcutRouter } from "../a11y/shortcut-router.ts";
import type { PendingRequestRecord, SessionRow, ThreadEventEnvelope } from "../transport/rpc-types.ts";

function envelope(overrides: Partial<ThreadEventEnvelope> = {}): ThreadEventEnvelope {
  return {
    sequence: 1,
    threadId: "agent:main:main",
    kind: "agent_message",
    ...overrides,
  };
}

function pendingRecord(overrides: Partial<PendingRequestRecord> = {}): PendingRequestRecord {
  return {
    id: "req-1",
    threadId: "agent:main:main",
    source: "exec_approval",
    state: "pending",
    createdAt: 100,
    expiresAt: null,
    payload: null,
    ...overrides,
  };
}

describe("MockGatewayClient", () => {
  it("resolves a registered request handler and logs every call", async () => {
    const gateway = new MockGatewayClient();
    gateway.onRequest("thread.pending.list", async () => ({ pending: [] }));

    const result = await gateway.request("thread.pending.list", { threadId: "agent:main:main" });

    expect(result).toEqual({ pending: [] });
    expect(gateway.requestLog).toEqual([
      { method: "thread.pending.list", params: { threadId: "agent:main:main" } },
    ]);
  });

  it("rejects every request while the mocked connection is offline", async () => {
    const gateway = new MockGatewayClient();
    gateway.onRequest("thread.pending.list", async () => ({ pending: [] }));
    gateway.setConnectionStatus("offline");

    await expect(gateway.request("thread.pending.list")).rejects.toThrow(/offline/);
  });

  it("delivers a pushed thread event to both onEvent and onThreadEvent subscribers", () => {
    const gateway = new MockGatewayClient();
    const seenFrames: unknown[] = [];
    const seenEnvelopes: ThreadEventEnvelope[] = [];
    gateway.onEvent((frame) => seenFrames.push(frame));
    gateway.onThreadEvent((env) => seenEnvelopes.push(env));

    const env = envelope({ sequence: 7 });
    gateway.pushThreadEvent(env);

    expect(seenEnvelopes).toEqual([env]);
    expect(seenFrames).toEqual([{ type: "event", event: "thread.event", payload: env }]);
  });
});

describe("MetreE2EHarness: 30s disconnect/reconnect replay consistency", () => {
  it("buffers envelopes pushed while offline and replays them once, with zero duplication on reconnect", () => {
    const harness = new MetreE2EHarness();

    harness.broadcastThreadEvent(envelope({ sequence: 1 }));
    harness.disconnect();
    expect(harness.connectionModel.status).toBe("offline");
    expect(harness.canRetryConnection).toBe(true);

    // Two more envelopes arrive at the gateway while this subscriber is offline.
    harness.gateway.pushThreadEvent(envelope({ sequence: 2 }));
    harness.gateway.pushThreadEvent(envelope({ sequence: 3 }));
    expect(harness.reconnect.deliveredEnvelopes).toHaveLength(1); // not yet buffered in -- offline, not delivered live

    harness.beginReconnectAttempt(1, 1_000);
    expect(harness.connectionModel.status).toBe("reconnecting");

    const replayed = harness.completeReconnect();

    expect(replayed.map((env) => env.sequence)).toEqual([2, 3]);
    expect(harness.connectionModel.status).toBe("online");
    expect(harness.canRetryConnection).toBe(false);

    // Same set of sequences, delivered once each: identical to an uninterrupted live delivery.
    expect(harness.reconnect.projectTurnItems().map((item) => item.sequence)).toEqual([1, 2, 3]);
  });

  it("stays fully consistent even if the gateway re-sends an overlapping replay window", () => {
    const gateway = new MockGatewayClient();
    const simulator = new ReconnectReplaySimulator(gateway);

    gateway.pushThreadEvent(envelope({ sequence: 1 }));
    simulator.disconnect();
    gateway.pushThreadEvent(envelope({ sequence: 2 }));
    simulator.reconnect();
    // A defensive re-delivery of the last pre-gap sequence alongside the next one --
    // thread-store's own dedup-by-sequence (last write wins) must absorb this.
    gateway.pushThreadEvent(envelope({ sequence: 2 }));
    gateway.pushThreadEvent(envelope({ sequence: 3 }));

    const items = simulator.projectTurnItems();
    expect(items.map((item) => item.sequence)).toEqual([1, 2, 3]);
  });
});

describe("MetreE2EHarness: dual-client same-session consistency", () => {
  it("produces an identical turn-item projection for two clients fed the same envelopes out of order", () => {
    const validator = new DualClientConsistencyValidator();
    const e1 = envelope({ sequence: 1 });
    const e2 = envelope({ sequence: 2 });
    const e3 = envelope({ sequence: 3 });

    // Client A receives them in order; client B's network reorders 2 and 3.
    validator.deliver(e1);
    validator.deliver(e2, "a");
    validator.deliver(e3, "a");
    validator.deliver(e3, "b");
    validator.deliver(e2, "b");

    const result = validator.check();

    expect(result.equal).toBe(true);
    expect(result.clientATurnItems.map((item) => item.sequence)).toEqual([1, 2, 3]);
    expect(result.clientBTurnItems.map((item) => item.sequence)).toEqual([1, 2, 3]);
  });

  it("ignores object key order at the envelope and nested array levels without changing either input", () => {
    const validator = new DualClientConsistencyValidator();
    const left = Object.freeze(envelope({
      payload: Object.freeze({ parts: Object.freeze([Object.freeze({ text: "A", index: 0 })]), done: false }),
    }));
    const right = Object.freeze({
      payload: Object.freeze({ done: false, parts: Object.freeze([Object.freeze({ index: 0, text: "A" })]) }),
      kind: left.kind,
      threadId: left.threadId,
      sequence: left.sequence,
    });
    const before = JSON.stringify([left, right]);
    validator.deliver(left, "a");
    validator.deliver(right, "b");
    const result = validator.check();
    expect(result.equal).toBe(true);
    expect(JSON.stringify([left, right])).toBe(before);
    expect(result.clientATurnItems).toEqual(result.clientBTurnItems);
  });

  it("compares a projected wake detail by its own keys, even on a null-prototype object", () => {
    const validator = new DualClientConsistencyValidator();
    const wake = (detail: unknown) =>
      envelope({ kind: "continuation_wake", payload: { jobId: "j1", detail } });
    const detail = { ["__proto__"]: { value: 1 }, label: "ok" };
    Object.setPrototypeOf(detail, null);
    validator.deliver(wake(Object.freeze(detail)), "a");
    validator.deliver(wake({ label: "ok", ["__proto__"]: { value: 1 } }), "b");
    expect(validator.check().equal).toBe(true);
    validator.deliver(wake({ label: "ok", ["__proto__"]: { value: 2 } }), "b");
    expect(validator.check().equal).toBe(false);
  });

  it("preserves array order, value types, missing fields and array versus object distinctions", () => {
    const payload = { rows: ["a", "b"], count: 0 };
    for (const other of [
      { rows: ["b", "a"], count: 0 },
      { rows: ["a", "b"], count: "0" },
      { rows: ["a", "b"] },
      { rows: ["a", "b"], total: 0 },
      { rows: { 0: "a", 1: "b" }, count: 0 },
    ]) {
      const validator = new DualClientConsistencyValidator();
      validator.deliver(envelope({ payload }), "a");
      validator.deliver(envelope({ payload: other }), "b");
      expect(validator.check().equal).toBe(false);
    }
  });

  it("compares the latest projected values after overlapping, out-of-order replay", () => {
    const validator = new DualClientConsistencyValidator();
    validator.deliver(envelope({ sequence: 2 }));
    validator.deliver(envelope({ payload: { text: "old" } }));
    validator.deliver(envelope({ payload: { text: "new", count: -0 } }), "a");
    expect(validator.check().equal).toBe(false);
    validator.deliver(envelope({ payload: { count: 0, text: "new" } }), "b");
    const result = validator.check();
    expect(result.equal).toBe(true);
    expect(result.clientATurnItems.map((item) => item.sequence)).toEqual([1, 2]);
  });

  it("flags a real divergence (one client missing an envelope) instead of silently passing", () => {
    const validator = new DualClientConsistencyValidator();
    validator.deliver(envelope({ sequence: 1 }));
    validator.deliver(envelope({ sequence: 2 }), "a"); // client B never gets sequence 2

    expect(validator.check().equal).toBe(false);
  });
});

describe("MetreE2EHarness: lock state blocks shortcut passthrough across every registered layer", () => {
  it("routes Escape to lock-or-modal alone even with all six explicit layers simultaneously active", () => {
    const harness = new MetreE2EHarness();
    for (const id of EXPLICIT_SHORTCUT_LAYER_IDS) {
      harness.shortcutLayers[id].setActive(true);
    }

    const handled = harness.shortcutRouter.dispatch({
      key: "Escape",
      metaKey: false,
      ctrlKey: false,
      shiftKey: false,
      isComposing: false,
    });

    expect(handled).toBe(true);
    expect(harness.shortcutLayers["lock-or-modal"].handledActions).toEqual(["escape"]);
    for (const id of EXPLICIT_SHORTCUT_LAYER_IDS) {
      if (id === "lock-or-modal") {
        continue;
      }
      expect(harness.shortcutLayers[id].handledActions).toEqual([]);
    }
  });

  it("falls through to the resolved top-priority active layer even when lock-or-modal is inactive", () => {
    const harness = new MetreE2EHarness();
    harness.shortcutLayers.overlay.setActive(true);
    harness.shortcutLayers.workbench.setActive(true);

    harness.shortcutRouter.dispatch({
      key: "Escape",
      metaKey: false,
      ctrlKey: false,
      shiftKey: false,
      isComposing: false,
    });

    expect(harness.shortcutLayers.overlay.handledActions).toEqual(["escape"]);
    expect(harness.shortcutLayers.workbench.handledActions).toEqual([]);
  });

  it("lets an IME composition event through untouched regardless of which layers are active", () => {
    const harness = new MetreE2EHarness();
    for (const id of EXPLICIT_SHORTCUT_LAYER_IDS) {
      harness.shortcutLayers[id].setActive(true);
    }

    const handled = harness.shortcutRouter.dispatch({
      key: "Escape",
      metaKey: false,
      ctrlKey: false,
      shiftKey: false,
      isComposing: true,
    });

    expect(handled).toBe(false);
    for (const id of EXPLICIT_SHORTCUT_LAYER_IDS) {
      expect(harness.shortcutLayers[id].handledActions).toEqual([]);
    }
  });

  it("cooperates with FocusManager: lock-or-modal's handle can pop the top focus layer on Escape", () => {
    const router = new ShortcutRouter();
    const dismissed: string[] = [];
    const lockLayer = createHarnessShortcutLayer("lock-or-modal", {
      onHandle: (action, _event) => {
        if (action !== "escape") {
          return false;
        }
        return true;
      },
    });
    router.registerLayer(lockLayer.descriptor);
    lockLayer.setActive(true);

    const harness = new MetreE2EHarness();
    const handle = harness.focusManager.pushLayer({
      id: "lock-or-modal",
      anchorEl: null,
      onDismiss: () => dismissed.push("lock-or-modal"),
    });

    router.dispatch({ key: "Escape", metaKey: false, ctrlKey: false, shiftKey: false, isComposing: false });
    handle.dismiss();

    expect(lockLayer.handledActions).toEqual(["escape"]);
    expect(dismissed).toEqual(["lock-or-modal"]);
    expect(harness.focusManager.depth).toBe(0);
  });
});

describe("MetreE2EHarness: child-session approval floats up to the parent", () => {
  it("tags a descendant's pending request and lifts it above the parent's own queue by createdAt", () => {
    const harness = new MetreE2EHarness({ threadId: "agent:main:main" });
    const own = [pendingRecord({ id: "own-1", createdAt: 200 })];
    const descendants = [
      pendingRecord({
        id: "child-1",
        threadId: "agent:main:sub",
        childThreadId: "agent:main:sub",
        childTitle: "子任务 A",
        createdAt: 50,
      }),
    ];

    const queue = harness.approvalQueueFor(own, descendants);

    expect(queue.primary?.id).toBe("child-1");
    expect(queue.primary?.isDescendant).toBe(true);
    expect(queue.primary?.childTitle).toBe("子任务 A");
    expect(queue.queued.map((item) => item.id)).toEqual(["own-1"]);
  });

  it("surfaces a child session's unresolved question in the parent's score view", () => {
    const harness = new MetreE2EHarness();
    const sessions: SessionRow[] = [
      { key: "agent:main:main", label: "主会话", hasActiveRun: true },
      { key: "agent:main:sub", label: "子任务", hasActiveRun: true, parentSessionKey: "agent:main:main" },
    ];
    const pending = [
      pendingRecord({
        id: "ask-1",
        threadId: "agent:main:sub",
        source: "user_question",
        payload: { sessionKey: "agent:main:sub", summary: "是否允许覆盖文件？" },
      }),
    ];

    const score = harness.scoreViewFor(sessions, [], pending);

    expect(score.pending).toHaveLength(1);
    expect(score.pending[0]).toMatchObject({
      id: "ask-1",
      sessionKey: "agent:main:sub",
      summary: "是否允许覆盖文件？",
    });
    const childVoice = score.voices.find((voice) => voice.key === "agent:main:sub");
    expect(childVoice?.mark).toBe("wait");
  });
});

describe("MetreE2EHarness: #834 820px overlay must clear the topbar", () => {
  it("falls back to a full-width overlay below the dock breakpoint and respects the topbar inset", () => {
    const harness = new MetreE2EHarness();

    const layout = harness.splitLayoutFor(820, null);

    expect(layout.mode).toBe("overlay");
    expect(layout.panelWidth).toBe(820);
    expect(harness.isOverlayClearOfTopbar(56, 56)).toBe(true);
    expect(harness.isOverlayClearOfTopbar(56, 40)).toBe(false);
  });

  it("docks at >= the split breakpoint instead of floating", () => {
    const harness = new MetreE2EHarness();

    const layout = harness.splitLayoutFor(1440, null);

    expect(layout.mode).toBe("dock");
  });
});

describe("registerAllExplicitLayers", () => {
  it("registers exactly the six explicit layer ids, each starting inactive", () => {
    const router = new ShortcutRouter();
    const layers = registerAllExplicitLayers(router);

    for (const id of EXPLICIT_SHORTCUT_LAYER_IDS) {
      expect(router.isLayerRegistered(id)).toBe(true);
      expect(layers[id].isActive()).toBe(false);
    }
    expect(router.isLayerRegistered("ime")).toBe(false); // implicit, never registered
    expect(router.isLayerRegistered("workspace")).toBe(false); // implicit, never registered
  });
});
