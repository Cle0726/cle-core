/* @vitest-environment jsdom */
// K8-3 PR-2b/PR-2c tests for the metre-app <-> thread-store wiring and the
// a11y/offline/shell/telemetry layer wiring added in this slice.
//
// Covers the two consistency properties required by
// briefs/cle-core-1120/K8-3-FRONTEND-DESIGN.md §4 L289 for PR-2b:
//  1. 30s disconnect/reconnect: a client that misses live envelopes while
//     disconnected still ends up with the exact same turn-item projection
//     once reconnected, as a client that was connected the whole time.
//  2. Dual-client same-session consistency: two independent bridges against
//     the same gateway state converge to an identical projection.
//
// Plus this slice's own pure logic:
//  3. resolveWorkspaceShortcut: shortcut-action -> workspace effect mapping.
//  4. deriveConnectionModel: GatewayConnectionState -> ConnectionModel step,
//     including the "never shows offline before the first successful
//     connect" guard.
//
// MetreThreadBridge/resolveWorkspaceShortcut/deriveConnectionModel are all
// deliberately framework-free (see components/metre-app.ts), so these tests
// exercise them directly without mounting any Lit component or touching the
// DOM.

import { afterEach, describe, expect, it, vi } from "vitest";
import {
  buildScenarioDiffText,
  canRenderLiveApprovalModal,
  canRenderLiveLockGate,
  closeLiveOverlay,
  deriveConnectionModel,
  HOME_STAGE_DEFAULT_MODEL,
  MetreApp,
  MetreThreadBridge,
  nextSidebarToggle,
  nextTopbarPaneMode,
  projectLiveEnsembleBoardModel,
  resolveCommandPaletteAction,
  resolveEffectiveSettings,
  resolveScenarioFromQuery,
  resolveSessionLabel,
  resolveSplitMode,
  resolveSplitModeFromMedia,
  resolveWorkspaceShortcut,
  safetyControllerCacheKeyChanged,
  sidebarYieldsToWorkbench,
  stripTempoArrow,
  toggleLiveOverlay,
  toThreadTurnItem,
} from "./metre-app.js";
import { DEFAULT_METRE_SETTINGS, type MetreSettingsState } from "./settings/settings-store.js";
import type { MetreSettingsPanel } from "./settings/metre-settings-panel.js";
import type { MetreApprovalModal } from "./approval/metre-approval-modal.js";
import type { MetreLockGate } from "./approval/metre-lock-gate.js";
import type { MetreSessionMeta } from "./session-meta/metre-session-meta.js";
import { ApprovalController } from "./approval/approval-controller.js";
import { MetreLockController } from "./approval/metre-lock-controller.js";
import type { ApprovalQueue } from "./approval/approval-queue-store.js";
import { parseUnifiedDiff } from "./diff/diff-parser.js";
import { INITIAL_CONNECTION_MODEL, startReconnecting } from "../state/connection-state.js";
import type { ThreadEventEnvelope, ThreadEventsReplayResult } from "../transport/rpc-types.js";
import type { ThreadRpc } from "../transport/thread-stream-client.js";
import type { SafetyControllerPorts } from "../controllers/safety-controller.js";
import { RECAP_DISMISSED_MONTH_STORAGE_KEY } from "../controllers/recap-telemetry-wire.js";
import type { CompareModel } from "../state/compare-state.js";
import type { EngineMenuState } from "./engine-menu/engine-menu-state.js";
import { loadScenarioFixture } from "../testing/scenario-loader.js";
import { buildScenarioAppSnapshot } from "../testing/scenario-app-model.js";

const THREAD_ID = "t1";

describe("MetreApp live recap boot", () => {
  afterEach(() => {
    document.querySelector("metre-app")?.remove();
    localStorage.removeItem(RECAP_DISMISSED_MONTH_STORAGE_KEY);
  });

  it("loads from the live session model, persists dismissal, and stops listening on detach", async () => {
    const request = vi.fn(async (_method: string, _params: Readonly<Record<string, unknown>>) => ({
      totals: { input: 100, output: 25 },
      sessions: [{ key: "t1", input: 100, output: 25 }],
      latency: { sampleCount: 1, avgFirstTokenMs: 100, avgTotalMs: 300, p95TotalMs: 300 },
    }));
    const app = document.createElement("metre-app");
    app.model = { ...app.model, rpc: { request }, sessions: [{ key: "t1", label: "主对话" }] };
    document.body.appendChild(app);
    await app.updateComplete;
    expect(request).not.toHaveBeenCalledWith("sessions.usage", expect.anything());

    app.model = { ...app.model, connection: "connected" };
    await vi.waitFor(() => expect(app.shadowRoot?.querySelector("metre-recap-bar")).not.toBeNull());
    expect(request).toHaveBeenCalledWith("sessions.usage", {
      startDate: expect.stringMatching(/^\d{4}-\d{2}-01$/),
      endDate: expect.stringMatching(/^\d{4}-\d{2}-(28|29|30|31)$/),
      mode: "specific",
      utcOffset: expect.stringMatching(/^UTC[+-]\d{1,2}(:\d{2})?$/),
      groupBy: "family",
      limit: 500,
    });

    app.dispatchEvent(new CustomEvent("metre-recap-dismissed"));
    await app.updateComplete;
    expect(app.shadowRoot?.querySelector("metre-recap-bar")).toBeNull();
    expect(localStorage.getItem(RECAP_DISMISSED_MONTH_STORAGE_KEY)).toMatch(/^\d{4}-\d{2}$/);
    app.remove();
    localStorage.removeItem(RECAP_DISMISSED_MONTH_STORAGE_KEY);
    app.dispatchEvent(new CustomEvent("metre-recap-dismissed"));
    expect(localStorage.getItem(RECAP_DISMISSED_MONTH_STORAGE_KEY)).toBeNull();
  });

  it("refreshes live usage when an onThreadEvent arrives after the throttle window", async () => {
    const request = vi.fn(async (method: string) => {
      if (method !== "sessions.usage") {
        return {};
      }
      return { sessions: [{ key: THREAD_ID }], totals: { input: 1, output: 2 } };
    });
    const app = document.createElement("metre-app");
    app.model = {
      ...app.model,
      rpc: { request },
      sessions: [{ key: THREAD_ID, label: "Test" }],
      connection: "connected",
    };
    document.body.appendChild(app);
    await vi.waitFor(() => expect(app.shadowRoot?.querySelector("metre-recap-bar")).not.toBeNull());
    const usageCalls = () => request.mock.calls.filter(([method]) => method === "sessions.usage");
    expect(usageCalls()).toHaveLength(1);
    const now = Date.now.bind(Date);
    const clock = vi.spyOn(Date, "now").mockImplementation(() => now() + 60_000);
    try {
      app.onThreadEvent(envelope(1));
      expect(usageCalls()).toHaveLength(2);
    } finally {
      clock.mockRestore();
    }
  });

  it("renders live context as the composer's usage-ratio unless the shell supplies telemetrySummary", async () => {
    const totals = { input: 100, output: 25, cacheRead: 0, cacheWrite: 0, costUsd: 0 };
    const latency = { sampleCount: 1, avgFirstTokenMs: 10, avgTotalMs: 30, p95TotalMs: 30 };
    const request = vi.fn(async () => ({
      sessions: [{ key: THREAD_ID }],
      totals,
      latency,
      context: { used: 128, limit: 512 },
    }));
    const app = document.createElement("metre-app");
    app.model = {
      ...app.model,
      rpc: { request },
      sessions: [{ key: THREAD_ID, label: "Test" }],
      connection: "connected",
    };
    document.body.appendChild(app);
    const usageRatio = () => app.shadowRoot?.querySelector("metre-composer-bar")?.getAttribute("usage-ratio");
    await vi.waitFor(() => expect(usageRatio()).toBe("0.25"));
    app.model = {
      ...app.model,
      telemetrySummary: {
        usage: totals,
        latency,
        context: { used: 384, limit: 512, approximate: false, compactionBudget: null },
      },
    };
    await app.updateComplete;
    expect(usageRatio()).toBe("0.75");
  });
});

function envelope(sequence: number, kind = "assistant_message"): ThreadEventEnvelope {
  return { sequence, threadId: THREAD_ID, kind, at: sequence * 10, payload: { n: sequence } };
}

/**
 * A minimal fake gateway that retains every envelope "published" to it and
 * answers `thread.events.replay` the same way the real gateway contract
 * does: a full snapshot with no cursor, otherwise only events strictly
 * after the given cursor (mode "delta").
 */
class FakeGatewayServer {
  private readonly log: ThreadEventEnvelope[] = [];

  publish(event: ThreadEventEnvelope): void {
    this.log.push(event);
  }

  replay(params: Readonly<Record<string, unknown>>): ThreadEventsReplayResult {
    const afterSequence = typeof params.afterSequence === "number" ? params.afterSequence : 0;
    const events = this.log.filter((item) => item.sequence > afterSequence);
    const lastSequence = this.log.at(-1)?.sequence ?? afterSequence;
    return {
      threadId: THREAD_ID,
      mode: afterSequence > 0 ? "delta" : "snapshot",
      events,
      lastSequence,
      synchronized: true,
    };
  }

  /** A fresh RPC port bound to this server -- each caller gets its own ThreadRpc. */
  createRpc(): ThreadRpc {
    return {
      request: async (method: string, params: Readonly<Record<string, unknown>>) => {
        if (method !== "thread.events.replay") {
          throw new Error(`unexpected method: ${method}`);
        }
        return this.replay(params);
      },
    };
  }
}

describe("MetreThreadBridge reconnect consistency", () => {
  it("waits for the new gateway stream before returning its restarted timeline", async () => {
    const old = { ...envelope(1), streamId: "old" };
    const first = { ...envelope(1), streamId: "new" };
    const live = { ...envelope(2), streamId: "new" };
    let finish: (value: unknown) => void = () => {};
    let count = 0;
    const bridge = new MetreThreadBridge({
      rpc: {
        async request(method) {
          if (method !== "thread.events.replay") {
            return { messages: [] };
          }
          count += 1;
          if (count === 1) {
            return { threadId: THREAD_ID, mode: "snapshot", events: [old], lastSequence: 1, synchronized: true, streamId: "old" };
          }
          if (count === 2) {
            return await new Promise((resolve) => { finish = resolve; });
          }
          return { threadId: THREAD_ID, mode: "delta", events: [], lastSequence: 2, synchronized: true, streamId: "new" };
        },
      },
    });
    await bridge.sync(THREAD_ID);
    let settled = false;
    const pending = bridge.ingest(live).then((items) => { settled = true; return items; });
    await Promise.resolve();
    expect(settled).toBe(false);
    finish({ threadId: THREAD_ID, mode: "snapshot", events: [first], lastSequence: 1, synchronized: true, streamId: "new" });
    expect((await pending).map((item) => item.sequence)).toEqual([1, 2]);
  });

  it("converges to the same projection after a disconnect as a client that stayed connected", async () => {
    const server = new FakeGatewayServer();
    server.publish(envelope(1));
    server.publish(envelope(2));

    const connectedThroughout = new MetreThreadBridge({ rpc: server.createRpc() });
    const dropsConnection = new MetreThreadBridge({ rpc: server.createRpc() });

    // Both clients start identically: initial selection triggers a sync.
    await connectedThroughout.sync(THREAD_ID);
    await dropsConnection.sync(THREAD_ID);

    // More events arrive on the server while "connected" client stays live
    // and ingests them one by one, but the other client is disconnected and
    // never sees them (no ingest calls at all -- that's what a drop means).
    server.publish(envelope(3));
    server.publish(envelope(4));
    await connectedThroughout.ingest(envelope(3));
    await connectedThroughout.ingest(envelope(4));

    // dropsConnection missed both envelope(3) and envelope(4) entirely.
    expect(dropsConnection.projectedItems(THREAD_ID).map((item) => item.sequence)).toEqual([1, 2]);

    // Gateway reports reconnected -- the bridge closes the gap with a sync.
    const afterReconnect = await dropsConnection.handleConnectionRestored(THREAD_ID);

    expect(afterReconnect.map((item) => item.sequence)).toEqual([1, 2, 3, 4]);
    expect(afterReconnect).toEqual(connectedThroughout.projectedItems(THREAD_ID));
  });

  it("heals a live sequence gap without ever exposing a hole in the projection", async () => {
    const server = new FakeGatewayServer();
    server.publish(envelope(1));

    const bridge = new MetreThreadBridge({ rpc: server.createRpc() });
    await bridge.sync(THREAD_ID);

    // envelope(2) is lost in transit; the client only observes envelope(3)
    // live, which is a gap relative to its cursor (lastSequence=1).
    server.publish(envelope(2));
    server.publish(envelope(3));
    const items = await bridge.ingest(envelope(3));

    // ingest() awaits the triggered catch-up replay before returning, so the
    // gap is already healed by the time the caller observes the result.
    expect(items.map((item) => item.sequence)).toEqual([1, 2, 3]);
  });
});

describe("MetreThreadBridge dual-client same-session consistency", () => {
  it("two independent bridges against the same session converge to an identical projection", async () => {
    const server = new FakeGatewayServer();
    server.publish(envelope(1));

    const clientA = new MetreThreadBridge({ rpc: server.createRpc() });
    const clientB = new MetreThreadBridge({ rpc: server.createRpc() });
    await clientA.sync(THREAD_ID);
    await clientB.sync(THREAD_ID);

    // New turns arrive; both clients observe them live, but in a different
    // order (e.g. differing network timing) and one of them also has to
    // close a gap via sync rather than live ingest.
    server.publish(envelope(2));
    server.publish(envelope(3, "session_replaced"));

    const itemsA = await clientA.ingest(envelope(2));
    const itemsAFinal = await clientA.ingest(envelope(3, "session_replaced"));
    void itemsA;

    // clientB only sees the newer envelope live (simulating reordering /
    // coalescing at the transport level) and must heal the gap itself.
    const itemsBFinal = await clientB.ingest(envelope(3, "session_replaced"));

    expect(itemsAFinal.map((item) => item.sequence)).toEqual([1, 2, 3]);
    expect(itemsBFinal.map((item) => item.sequence)).toEqual([1, 2, 3]);
    expect(itemsAFinal).toEqual(itemsBFinal);

    // The session_replaced envelope must classify identically on both sides.
    const bannerA = itemsAFinal.find((item) => item.type === "session_replaced");
    const bannerB = itemsBFinal.find((item) => item.type === "session_replaced");
    expect(bannerA).toBeDefined();
    expect(bannerA).toEqual(bannerB);
  });
});

describe("resolveWorkspaceShortcut", () => {
  const baseEvent = { key: "", shiftKey: false };

  it("toggles the sidebar on toggle-sidebar, regardless of session state", () => {
    const effect = resolveWorkspaceShortcut("toggle-sidebar", baseEvent, {
      visibleSessionKeys: [],
      selectedKey: null,
    });
    expect(effect).toEqual({ kind: "toggle-sidebar" });
  });

  it("toggles the command palette on command-palette, regardless of session state", () => {
    const effect = resolveWorkspaceShortcut("command-palette", baseEvent, {
      visibleSessionKeys: [],
      selectedKey: null,
    });
    expect(effect).toEqual({ kind: "toggle-palette" });
  });

  it("resolves jump-session to the nth visible session by digit", () => {
    const effect = resolveWorkspaceShortcut(
      "jump-session",
      { key: "2", shiftKey: false },
      { visibleSessionKeys: ["s1", "s2", "s3"], selectedKey: "s1" },
    );
    expect(effect).toEqual({ kind: "jump", key: "s2" });
  });

  it("resolves jump-session to none when the digit is out of range", () => {
    const effect = resolveWorkspaceShortcut(
      "jump-session",
      { key: "9", shiftKey: false },
      { visibleSessionKeys: ["s1", "s2"], selectedKey: "s1" },
    );
    expect(effect).toEqual({ kind: "none" });
  });

  it("resolves cycle-session forward without shift", () => {
    const effect = resolveWorkspaceShortcut(
      "cycle-session",
      { key: "Tab", shiftKey: false },
      { visibleSessionKeys: ["s1", "s2", "s3"], selectedKey: "s1" },
    );
    expect(effect).toEqual({ kind: "jump", key: "s2" });
  });

  it("resolves cycle-session backward with shift", () => {
    const effect = resolveWorkspaceShortcut(
      "cycle-session",
      { key: "Tab", shiftKey: true },
      { visibleSessionKeys: ["s1", "s2", "s3"], selectedKey: "s1" },
    );
    expect(effect).toEqual({ kind: "jump", key: "s3" });
  });

  it("resolves cycle-session to none on an empty visible list", () => {
    const effect = resolveWorkspaceShortcut(
      "cycle-session",
      { key: "Tab", shiftKey: false },
      { visibleSessionKeys: [], selectedKey: null },
    );
    expect(effect).toEqual({ kind: "none" });
  });

  it("toggles the shortcuts help dialog on shortcut-help, regardless of session state", () => {
    const effect = resolveWorkspaceShortcut("shortcut-help", baseEvent, {
      visibleSessionKeys: [],
      selectedKey: null,
    });
    expect(effect).toEqual({ kind: "toggle-shortcuts-help" });
  });

  it("resolves new-session to new-session, regardless of session state", () => {
    const effect = resolveWorkspaceShortcut("new-session", baseEvent, {
      visibleSessionKeys: [],
      selectedKey: null,
    });
    expect(effect).toEqual({ kind: "new-session" });
  });

  it("resolves find-in-thread to open-find-bar only when a session is selected", () => {
    expect(
      resolveWorkspaceShortcut("find-in-thread", baseEvent, {
        visibleSessionKeys: ["s1"],
        selectedKey: "s1",
      }),
    ).toEqual({ kind: "open-find-bar" });
    expect(
      resolveWorkspaceShortcut("find-in-thread", baseEvent, {
        visibleSessionKeys: ["s1"],
        selectedKey: null,
      }),
    ).toEqual({ kind: "none" });
  });

  it.each(["escape", "submit", "none"] as const)(
    "resolves %s to none -- handled by higher layers or not claimed by workspace",
    (action) => {
      const effect = resolveWorkspaceShortcut(action, baseEvent, {
        visibleSessionKeys: ["s1"],
        selectedKey: "s1",
      });
      expect(effect).toEqual({ kind: "none" });
    },
  );
});

describe("deriveConnectionModel", () => {
  it("stays online and never flags hasEverConnected until the first connect succeeds", () => {
    const step = deriveConnectionModel(INITIAL_CONNECTION_MODEL, "connecting", false);
    expect(step).toEqual({ model: INITIAL_CONNECTION_MODEL, hasEverConnected: false });
  });

  it("marks hasEverConnected true on the first observed connected state", () => {
    const step = deriveConnectionModel(INITIAL_CONNECTION_MODEL, "connected", false);
    expect(step.hasEverConnected).toBe(true);
    expect(step.model.status).toBe("online");
  });

  it("does not flash offline for a disconnect observed before any successful connect", () => {
    const step = deriveConnectionModel(INITIAL_CONNECTION_MODEL, "disconnected", false);
    expect(step.model.status).toBe("online");
    expect(step.hasEverConnected).toBe(false);
  });

  it("goes offline on disconnected after having connected at least once", () => {
    const step = deriveConnectionModel(INITIAL_CONNECTION_MODEL, "disconnected", true);
    expect(step.model.status).toBe("offline");
    expect(step.hasEverConnected).toBe(true);
  });

  it("starts reconnecting on a reconnecting/connecting gateway state after having connected once", () => {
    const step = deriveConnectionModel(INITIAL_CONNECTION_MODEL, "reconnecting", true);
    expect(step.model.status).toBe("reconnecting");
  });

  it("leaves an already-reconnecting/offline model untouched while still not connected", () => {
    const reconnecting = startReconnecting(3, 12345);
    const step = deriveConnectionModel(reconnecting, "reconnecting", true);
    expect(step.model).toEqual(reconnecting);
  });

  it("returns to online from offline/reconnecting once the gateway reports connected", () => {
    const reconnecting = startReconnecting(2, null);
    const step = deriveConnectionModel(reconnecting, "connected", true);
    expect(step.model.status).toBe("online");
    expect(step.model.attempt).toBe(0);
  });
});

// K8-3 terminal-assembly slice (this file's own addition): scenario-mode URL
// resolution and the safety-controller rebuild policy. Both are pure/DOM-free
// by design (see metre-app.ts file header), so -- same rationale as
// MetreThreadBridge/resolveWorkspaceShortcut/deriveConnectionModel above --
// these are exercised directly without mounting any Lit component.

describe("HOME_STAGE_DEFAULT_MODEL", () => {
  it("keeps the empty stage free of explanatory copy (only the status pills)", () => {
    expect(HOME_STAGE_DEFAULT_MODEL).toEqual({ catStatus: "idle", guideText: "" });
  });
});

describe("resolveScenarioFromQuery", () => {
  it("returns null for an empty query string", () => {
    expect(resolveScenarioFromQuery("")).toBeNull();
  });

  it("returns null when the query carries no scenario param at all", () => {
    expect(resolveScenarioFromQuery("?theme=night")).toBeNull();
  });

  it("returns null for an unknown scenario id rather than throwing", () => {
    expect(resolveScenarioFromQuery("?scenario=not-a-real-scenario")).toBeNull();
  });

  it("returns null for an invalid theme value even with a known scenario id", () => {
    expect(resolveScenarioFromQuery("?scenario=mw-home-recap&theme=dusk")).toBeNull();
  });

  it("builds a snapshot for a known scenario id with default theme/motion/contrast", () => {
    const snapshot = resolveScenarioFromQuery("?scenario=mw-home-recap");
    expect(snapshot).not.toBeNull();
    expect(snapshot?.recapBar).not.toBeNull();
    expect(snapshot?.sessions.length).toBeGreaterThan(0);
  });

  it("is pure: the same query string always yields a deep-equal snapshot", () => {
    const first = resolveScenarioFromQuery("?scenario=mw-timeline-stream&theme=night");
    const second = resolveScenarioFromQuery("?scenario=mw-timeline-stream&theme=night");
    expect(first).toEqual(second);
  });

  it("accepts a leading-? and a bare query string identically", () => {
    const withLeadingMark = resolveScenarioFromQuery("?scenario=mw-diff-panel");
    const bare = resolveScenarioFromQuery("scenario=mw-diff-panel");
    expect(withLeadingMark).toEqual(bare);
  });
});

describe("safetyControllerCacheKeyChanged", () => {
  function fakePorts(): SafetyControllerPorts {
    return {
      lockPort: { request: async () => ({}) },
      approvalPort: { request: async () => ({}) },
      approvalThreadId: "ignored-at-this-layer",
      execApprovalsGateway: { get: async () => ({ file: { version: 1 } }), set: async () => ({ file: { version: 1 } }) },
      runtimePolicy: { maxRuntimeMode: "full-access" },
    };
  }

  it("reports no change from a null cache when basePorts is also null", () => {
    expect(safetyControllerCacheKeyChanged(null, null, null)).toBe(false);
  });

  it("reports a change from a null cache once real ports are supplied", () => {
    expect(safetyControllerCacheKeyChanged(null, fakePorts(), null)).toBe(true);
  });

  it("reports a change when ports go from present to null (safety layer being torn down)", () => {
    const ports = fakePorts();
    const cached = { basePorts: ports, approvalThreadId: "s1" };
    expect(safetyControllerCacheKeyChanged(cached, null, "s1")).toBe(true);
  });

  it("reports no change when the same ports object and the same selectedKey recur", () => {
    const ports = fakePorts();
    const cached = { basePorts: ports, approvalThreadId: "s1" };
    expect(safetyControllerCacheKeyChanged(cached, ports, "s1")).toBe(false);
  });

  it("reports a change when selectedKey changes even though the ports object is unchanged", () => {
    const ports = fakePorts();
    const cached = { basePorts: ports, approvalThreadId: "s1" };
    expect(safetyControllerCacheKeyChanged(cached, ports, "s2")).toBe(true);
  });

  it("treats a null selectedKey as the empty-string approvalThreadId, matching the real override", () => {
    const ports = fakePorts();
    const cached = { basePorts: ports, approvalThreadId: "" };
    expect(safetyControllerCacheKeyChanged(cached, ports, null)).toBe(false);
  });

  it("reports a change when the ports object identity changes even with the same selectedKey", () => {
    const cached = { basePorts: fakePorts(), approvalThreadId: "s1" };
    expect(safetyControllerCacheKeyChanged(cached, fakePorts(), "s1")).toBe(true);
  });
});

describe("scenario rendering helpers", () => {
  it("maps scenario turn-item kinds onto localized thread-store event kinds", () => {
    expect(
      toThreadTurnItem({ id: "m1", kind: "message", atMs: 1, summaryZh: "你好" }),
    ).toMatchObject({ type: "event", kind: "assistant_message" });
    expect(
      toThreadTurnItem({ id: "t1", kind: "thinking", atMs: 2, summaryZh: "比对中" }),
    ).toMatchObject({ type: "event", kind: "agent_thinking" });
    expect(
      toThreadTurnItem({ id: "c1", kind: "tool-call", atMs: 3, summaryZh: "读取文件" }),
    ).toMatchObject({ type: "event", kind: "tool_call" });
    expect(
      toThreadTurnItem({ id: "o1", kind: "command-output", atMs: 4, summaryZh: "通过" }),
    ).toMatchObject({ type: "event", kind: "command_output.delta" });
    expect(
      toThreadTurnItem({ id: "s1", kind: "session-divider", atMs: 5, summaryZh: "旧 → 新" }),
    ).toMatchObject({ type: "session_replaced", label: "切换记录" });
  });

  it("strips baked-in trailing chevron glyphs from tempo chip labels so arrows never double", () => {
    expect(stripTempoArrow("行进 ⌄")).toBe("行进");
    expect(stripTempoArrow("行进 ∨")).toBe("行进");
    expect(stripTempoArrow("稳步")).toBe("稳步");
  });

  it("builds valid unified diff text from DiffModel that parseUnifiedDiff parses into matching files", () => {
    const diffText = buildScenarioDiffText({
      fileCount: 3,
      fileTreeStatusesZh: ["新增", "修改", "删除"],
      hunkCount: 1,
    });
    const parsed = parseUnifiedDiff(diffText);
    expect(parsed.files).toHaveLength(3);
    expect(parsed.files.map((file) => file.status)).toEqual(["added", "modified", "deleted"]);
    expect(parsed.files[1]?.hunks).toHaveLength(1);
    expect(buildScenarioDiffText({ fileCount: 0, fileTreeStatusesZh: [], hunkCount: 0 })).toBe("");
  });
});

// K8-3 live-shell terminal assembly, Phase 1 (this file's own addition):
// the topbar pane-toggle and session-label pure helpers the real-time
// render path uses -- see metre-app.ts's file header.

describe("nextTopbarPaneMode", () => {
  it("opens a pane from closed", () => {
    expect(nextTopbarPaneMode(null, "score")).toBe("score");
  });

  it("switches straight from one open pane to a different one", () => {
    expect(nextTopbarPaneMode("score", "diff")).toBe("diff");
  });

  it("closes the pane when the already-active pane is selected again", () => {
    expect(nextTopbarPaneMode("workbench", "workbench")).toBeNull();
  });
});

describe("resolveSessionLabel", () => {
  const sessions = [
    { key: "s1", label: "第一个会话" },
    { key: "s2", label: "" },
    { key: "s3" },
  ];

  it("returns the matching session's label when present and non-empty", () => {
    expect(resolveSessionLabel(sessions, "s1")).toBe("第一个会话");
  });

  it("falls back to the raw key when the matching row's label is empty", () => {
    expect(resolveSessionLabel(sessions, "s2")).toBe("s2");
  });

  it("falls back to the raw key when the matching row carries no label field", () => {
    expect(resolveSessionLabel(sessions, "s3")).toBe("s3");
  });

  it("falls back to the raw key when no row matches at all", () => {
    expect(resolveSessionLabel(sessions, "unknown-key")).toBe("unknown-key");
  });
});

// K8-3 live-shell terminal assembly, Phase 2: responsive 920px splitMode,
// mutually-exclusive live overlays, command-palette action routing, and
// live ensemble board projection.

describe("resolveSplitMode & resolveSplitModeFromMedia", () => {
  it("switches to overlay strictly below 920px and stays docked at 920px+", () => {
    expect(resolveSplitMode(0)).toBe("overlay");
    expect(resolveSplitMode(640)).toBe("overlay");
    expect(resolveSplitMode(919)).toBe("overlay");
    expect(resolveSplitMode(920)).toBe("dock");
    expect(resolveSplitMode(1440)).toBe("dock");
  });

  it("maps narrow matchMedia matches boolean onto SplitMode", () => {
    expect(resolveSplitModeFromMedia(true)).toBe("overlay");
    expect(resolveSplitModeFromMedia(false)).toBe("dock");
  });
});

describe("narrow sidebar yields to an open workbench", () => {
  it("only yields in overlay mode while the workbench is open", () => {
    expect(sidebarYieldsToWorkbench("overlay", true)).toBe(true);
    expect(sidebarYieldsToWorkbench("overlay", false)).toBe(false);
    expect(sidebarYieldsToWorkbench("dock", true)).toBe(false);
    expect(sidebarYieldsToWorkbench("dock", false)).toBe(false);
  });

  it("brings a yielded sidebar back by closing the workbench, not by collapsing it", () => {
    for (const collapsed of [false, true]) {
      expect(nextSidebarToggle(collapsed, "overlay", true)).toEqual({
        sidebarCollapsed: false,
        closeWorkbench: true,
      });
    }
  });

  it("keeps the plain collapse/expand toggle everywhere else", () => {
    expect(nextSidebarToggle(false, "overlay", false)).toEqual({ sidebarCollapsed: true, closeWorkbench: false });
    expect(nextSidebarToggle(true, "overlay", false)).toEqual({ sidebarCollapsed: false, closeWorkbench: false });
    expect(nextSidebarToggle(false, "dock", true)).toEqual({ sidebarCollapsed: true, closeWorkbench: false });
    expect(nextSidebarToggle(true, "dock", false)).toEqual({ sidebarCollapsed: false, closeWorkbench: false });
  });
});

describe("toggleLiveOverlay & closeLiveOverlay", () => {
  it("opens from null, switches exclusively between overlays, and closes on repeat toggle", () => {
    expect(toggleLiveOverlay(null, "shortcuts-help")).toBe("shortcuts-help");
    expect(toggleLiveOverlay("shortcuts-help", "settings")).toBe("settings");
    expect(toggleLiveOverlay("settings", "export")).toBe("export");
    expect(toggleLiveOverlay("export", "export")).toBeNull();
  });

  it("switches exclusively into and out of the notifications overlay (W12 wiring)", () => {
    expect(toggleLiveOverlay(null, "notifications")).toBe("notifications");
    expect(toggleLiveOverlay("shortcuts-help", "notifications")).toBe("notifications");
    expect(toggleLiveOverlay("notifications", "notifications")).toBeNull();
  });

  it("closes only the matching overlay when a target is given, or any overlay when omitted", () => {
    expect(closeLiveOverlay("settings", "export")).toBe("settings");
    expect(closeLiveOverlay("settings", "settings")).toBeNull();
    expect(closeLiveOverlay("palette")).toBeNull();
    expect(closeLiveOverlay("notifications", "notifications")).toBeNull();
    expect(closeLiveOverlay("notifications", "export")).toBe("notifications");
  });
});

describe("resolveCommandPaletteAction", () => {
  it("routes built-in live overlay commands to open-overlay selections", () => {
    expect(resolveCommandPaletteAction("action:shortcuts-help")).toEqual({
      kind: "open-overlay",
      overlay: "shortcuts-help",
    });
    expect(resolveCommandPaletteAction("action:settings")).toEqual({
      kind: "open-overlay",
      overlay: "settings",
    });
    expect(resolveCommandPaletteAction("action:export")).toEqual({
      kind: "open-overlay",
      overlay: "export",
    });
  });

  it("routes session keys to jump selections", () => {
    expect(resolveCommandPaletteAction("agent:metre:s1")).toEqual({
      kind: "jump",
      key: "agent:metre:s1",
    });
  });
});

describe("projectLiveEnsembleBoardModel", () => {
  it("returns an empty non-loading model when absent", () => {
    expect(projectLiveEnsembleBoardModel(null)).toEqual({
      voices: [],
      pendingCount: 0,
      loading: false,
      stale: false,
    });
    expect(projectLiveEnsembleBoardModel(undefined)).toEqual({
      voices: [],
      pendingCount: 0,
      loading: false,
      stale: false,
    });
  });

  it("passes through an already-shaped EnsembleBoardModel unchanged", () => {
    const model = {
      voices: [
        {
          threadId: "t1",
          parentThreadId: null,
          title: "主声部",
          external: false,
          provider: null,
          mark: "run" as const,
          endedAt: null,
        },
      ],
      pendingCount: 2,
      loading: false,
      stale: true,
    };
    expect(projectLiveEnsembleBoardModel(model)).toBe(model);
  });

  it("projects a raw MetreBoardSnapshotView (#342/#349) onto EnsembleBoardModel", () => {
    const projected = projectLiveEnsembleBoardModel({
      generatedAt: 1000,
      voices: [
        {
          threadId: "t-ext-1",
          parentThreadId: "t-root",
          title: "外部编曲",
          model: "m1",
          external: true,
          provider: "ext",
          mark: "wait",
          status: "waiting",
          doing: true,
          startedAt: 900,
          endedAt: null,
          requestAt: 950,
          usage: { inputTokens: 10, outputTokens: 20, totalTokens: 30, points: 1 },
        },
      ],
      plan: [],
      pending: [
        {
          id: "p1",
          threadId: "t-ext-1",
          source: "approval",
          summary: "允许写入文件",
          createdAt: 960,
        },
      ],
      changes: [],
      measures: [],
      errors: [],
      usage: { inputTokens: 10, outputTokens: 20, totalTokens: 30, points: 1 },
      rawCount: 1,
      lastSequence: 5,
    });
    expect(projected).toEqual({
      voices: [
        {
          threadId: "t-ext-1",
          parentThreadId: "t-root",
          title: "外部编曲",
          external: true,
          provider: "ext",
          mark: "wait",
          endedAt: null,
        },
      ],
      pendingCount: 1,
      loading: false,
      stale: false,
    });
  });
});

describe("resolveEffectiveSettings & live safety overlay gates", () => {
  it("prefers local settings draft over model settings, falling back to defaults", () => {
    const hostSettings: MetreSettingsState = { ...DEFAULT_METRE_SETTINGS, highContrast: true };
    const draftSettings: MetreSettingsState = { ...hostSettings, reducedMotion: true };

    expect(resolveEffectiveSettings(undefined, null)).toEqual(DEFAULT_METRE_SETTINGS);
    expect(resolveEffectiveSettings(hostSettings, null)).toBe(hostSettings);
    expect(resolveEffectiveSettings(hostSettings, draftSettings)).toBe(draftSettings);
  });

  it("gates approval modal and lock gate on having both active state AND a controller", () => {
    const queueWithPrimary: ApprovalQueue = {
      primary: {
        id: "req-1",
        threadId: "t1",
        source: "exec_approval",
        state: "pending",
        isDescendant: false,
        payload: null,
        createdAt: 1,
      },
      queued: [],
    };
    const approvalController = new ApprovalController(
      { request: vi.fn(async () => ({ items: [] })) },
      "t1",
    );
    expect(canRenderLiveApprovalModal(queueWithPrimary, null)).toBe(false);
    expect(canRenderLiveApprovalModal({ primary: null, queued: [] }, approvalController)).toBe(false);
    expect(canRenderLiveApprovalModal(queueWithPrimary, approvalController)).toBe(true);

    const lockController = new MetreLockController({ request: vi.fn(async () => ({})) });
    expect(canRenderLiveLockGate({ locked: true, required: true, unlocked: false, lockedUntil: 0, configured: true }, null)).toBe(false);
    expect(canRenderLiveLockGate({ locked: false, required: true, unlocked: true, lockedUntil: 0, configured: true }, lockController)).toBe(false);
    expect(canRenderLiveLockGate({ locked: true, required: true, unlocked: false, lockedUntil: 0, configured: true }, lockController)).toBe(true);
  });
});

describe("MetreApp live-mode DOM wiring for settings, approval, and lock overlays", () => {
  afterEach(() => {
    document.body.innerHTML = "";
  });

  it("handles metre-settings-change and metre-settings-reset by updating panel model and notifying host", async () => {
    const onSettingsChange = vi.fn();
    const app = document.createElement("metre-app") as MetreApp;
    app.model = {
      sessions: [],
      connection: "connected",
      selectedKey: null,
      settings: DEFAULT_METRE_SETTINGS,
      onSettingsChange,
    };
    document.body.appendChild(app);
    await app.updateComplete;

    app.dispatchEvent(new CustomEvent("metre-open-settings", { bubbles: true, composed: true }));
    await app.updateComplete;

    const panel = app.shadowRoot!.querySelector<MetreSettingsPanel>("metre-settings-panel");
    expect(panel).not.toBeNull();
    expect(panel!.model).toEqual(DEFAULT_METRE_SETTINGS);

    const updated: MetreSettingsState = { ...DEFAULT_METRE_SETTINGS, highContrast: true };
    panel!.dispatchEvent(
      new CustomEvent("metre-settings-change", {
        detail: { settings: updated },
        bubbles: true,
        composed: true,
      }),
    );
    await app.updateComplete;

    expect(onSettingsChange).toHaveBeenCalledWith(updated);
    expect(panel!.model).toEqual(updated);

    panel!.dispatchEvent(
      new CustomEvent("metre-settings-reset", {
        detail: { settings: DEFAULT_METRE_SETTINGS },
        bubbles: true,
        composed: true,
      }),
    );
    await app.updateComplete;

    expect(onSettingsChange).toHaveBeenLastCalledWith(DEFAULT_METRE_SETTINGS);
    expect(panel!.model).toEqual(DEFAULT_METRE_SETTINGS);
  });

  it.each(["before", "after"])("isolates title drafts when blur fires %s a same-label session switch renders", async (timing) => {
    const app = document.createElement("metre-app") as MetreApp;
    app.model = {
      sessions: [{ key: "a", label: "同名" }, { key: "b", label: "同名" }],
      connection: "connected",
      selectedKey: "a",
    };
    const rename = vi.fn();
    app.addEventListener("metre-session-rename", rename);
    document.body.appendChild(app);
    await app.updateComplete;
    const card = () => app.shadowRoot!.querySelector<MetreSessionMeta>("metre-session-meta")!;
    const first = card();
    await first.updateComplete;
    first.shadowRoot!.querySelector<HTMLElement>(".title-text")!.click();
    await first.updateComplete;
    const draft = first.shadowRoot!.querySelector<HTMLInputElement>("input")!;
    draft.value = "甲的草稿";
    draft.dispatchEvent(new Event("input"));
    app.model = { ...app.model };
    await app.updateComplete;
    expect(card().shadowRoot!.querySelector("input")?.value).toBe("甲的草稿");

    app.model = { ...app.model, selectedKey: "b" };
    if (timing === "after") {
      await app.updateComplete;
    }
    draft.dispatchEvent(new Event("blur"));
    await app.updateComplete;
    await card().updateComplete;
    expect(rename).not.toHaveBeenCalled();
    expect(card()).not.toBe(first);
    expect(card().shadowRoot!.querySelector("input")).toBeNull();
    expect(card().model.title).toBe("同名");
  });

  it("mounts metre-session-meta with the selected session's title/lock state, forwards a rename as metre-session-rename, and omits the card with no selection", async () => {
    const app = document.createElement("metre-app") as MetreApp;
    app.model = {
      sessions: [{ key: "t1", label: "旧标题" }],
      connection: "connected",
      selectedKey: null,
      locked: true,
    };
    document.body.appendChild(app);
    await app.updateComplete;

    // No session selected: the card must not mount (nothing to rename).
    expect(app.shadowRoot!.querySelector("metre-session-meta")).toBeNull();

    app.model = { ...app.model, selectedKey: "t1" };
    await app.updateComplete;

    const meta = app.shadowRoot!.querySelector<MetreSessionMeta>("metre-session-meta");
    expect(meta).not.toBeNull();
    expect(meta!.model).toEqual({ title: "旧标题", pinnedSummary: "", locked: true });

    const onRename = vi.fn();
    app.addEventListener("metre-session-rename", onRename);
    meta!.dispatchEvent(
      new CustomEvent("metre-session-meta-rename", {
        detail: { title: "新标题" },
        bubbles: true,
        composed: true,
      }),
    );

    expect(onRename).toHaveBeenCalledTimes(1);
    expect((onRename.mock.calls[0]![0] as CustomEvent).detail).toEqual({
      key: "t1",
      title: "新标题",
    });
  });

  it("wires approvalController and onApprovalQueueChanged to metre-approval-modal, and omits modal without controller", async () => {
    const queue: ApprovalQueue = {
      primary: {
        id: "req-1",
        threadId: "t1",
        source: "exec_approval",
        state: "pending",
        isDescendant: false,
        payload: null,
        createdAt: 1,
      },
      queued: [],
    };
    const app = document.createElement("metre-app") as MetreApp;
    app.model = {
      sessions: [],
      connection: "connected",
      selectedKey: "t1",
      approvalQueue: queue,
    };
    document.body.appendChild(app);
    await app.updateComplete;

    // Without approvalController, an inoperable modal must not mount.
    expect(app.shadowRoot!.querySelector("metre-approval-modal")).toBeNull();

    const approvalController = new ApprovalController(
      { request: vi.fn(async () => ({ items: [] })) },
      "t1",
    );
    const onApprovalQueueChanged = vi.fn();
    app.model = {
      ...app.model,
      approvalController,
      onApprovalQueueChanged,
    };
    await app.updateComplete;

    const modal = app.shadowRoot!.querySelector<MetreApprovalModal>("metre-approval-modal");
    expect(modal).not.toBeNull();
    expect(modal!.controller).toBe(approvalController);
    expect(modal!.onQueueChanged).toBe(onApprovalQueueChanged);
    expect(modal!.queue).toBe(queue);
  });

  it("wires lockController, onUnlocked, onCancel, and dismissible on metre-lock-gate, and omits gate without controller", async () => {
    const app = document.createElement("metre-app") as MetreApp;
    app.model = {
      sessions: [],
      connection: "connected",
      selectedKey: null,
      lockStatus: { locked: true, required: true, unlocked: false, lockedUntil: 0, configured: true },
    };
    document.body.appendChild(app);
    await app.updateComplete;

    // Without lockController, an un-unlockable dead-end gate must not mount.
    expect(app.shadowRoot!.querySelector("metre-lock-gate")).toBeNull();

    const lockController = new MetreLockController({ request: vi.fn(async () => ({})) });
    const onLockUnlocked = vi.fn();
    app.model = {
      ...app.model,
      lockController,
      onLockUnlocked,
    };
    await app.updateComplete;

    const gate = app.shadowRoot!.querySelector<MetreLockGate>("metre-lock-gate");
    expect(gate).not.toBeNull();
    expect(gate!.controller).toBe(lockController);
    expect(gate!.onUnlocked).toBe(onLockUnlocked);
    expect(gate!.dismissible).toBe(false);

    const onLockCancel = vi.fn();
    app.model = {
      ...app.model,
      onLockCancel,
    };
    await app.updateComplete;

    expect(gate!.onCancel).toBe(onLockCancel);
    expect(gate!.dismissible).toBe(true);
  });

  it.each([
    {
      reason: "unknown method: pinkie.metre.memory",
      expectedAlert: "记忆服务未启用",
      editorAvailable: false,
    },
    {
      reason: "connection lost",
      expectedAlert: "加载项目记忆失败",
      editorAvailable: true,
    },
  ])("shows one project memory alert for $reason", async ({ reason, expectedAlert, editorAvailable }) => {
    const sessionKey = "agent:metre:memory-errors";
    const request = vi.fn(async (method: string) => {
      if (method === "pinkie.metre.memory") {
        throw new Error(reason);
      }
      if (method === "chat.history") {
        return { sessionKey, messages: [] };
      }
      return { threadId: sessionKey, mode: "snapshot", events: [], lastSequence: 0, synchronized: true };
    });
    const app = document.createElement("metre-app") as MetreApp;
    app.model = {
      sessions: [{ key: sessionKey, label: "主对话" }],
      connection: "connected",
      selectedKey: sessionKey,
      rpc: { request },
    };
    document.body.appendChild(app);
    await app.updateComplete;

    window.dispatchEvent(new KeyboardEvent("keydown", { key: "k", ctrlKey: true, cancelable: true }));
    await app.updateComplete;
    const palette = app.shadowRoot!.querySelector("metre-command-palette")!;
    const command = [...palette.shadowRoot!.querySelectorAll<HTMLElement>('[role="option"]')]
      .find((option) => option.textContent?.includes("项目记忆"));
    expect(command).toBeDefined();
    command!.click();

    await vi.waitFor(() => {
      const overlay = app.shadowRoot!.querySelector('section[aria-label="项目记忆"]');
      expect(overlay).not.toBeNull();
      const feedback = [...overlay!.querySelectorAll('[role="status"], [role="alert"]')];
      expect(feedback.map((message) => [message.getAttribute("role"), message.textContent]))
        .toEqual([["alert", expectedAlert]]);
      expect(overlay!.querySelector("metre-memory-editor") !== null).toBe(editorAvailable);
    });
    expect(request).toHaveBeenCalledWith("pinkie.metre.memory", { sessionKey, action: "list" });
  });

  it("loads chat.history on session select and immediately echoes optimistic user messages via recordOptimisticUserMessage", async () => {
    const rpc: ThreadRpc = {
      request: vi.fn(async (method: string) => {
        if (method === "chat.history") {
          return {
            sessionKey: "agent:metre:old-dom",
            messages: [
              { id: "m1", role: "user", content: "历史问题" },
              { id: "m2", role: "assistant", content: "历史答案" },
            ],
          };
        }
        return {
          threadId: "agent:metre:old-dom",
          mode: "snapshot",
          events: [],
          lastSequence: 0,
          synchronized: true,
        };
      }),
    };
    const app = document.createElement("metre-app") as MetreApp;
    app.model = {
      sessions: [{ key: "agent:metre:old-dom", label: "旧会话" }],
      connection: "connected",
      selectedKey: "agent:metre:old-dom",
      rpc,
    };
    document.body.appendChild(app);
    await app.updateComplete;
    await vi.waitFor(() => {
      const timeline = app.shadowRoot!.querySelector("metre-timeline") as
        | (HTMLElement & { items: readonly unknown[] })
        | null;
      expect(timeline?.items).toHaveLength(2);
    });

    app.recordOptimisticUserMessage("agent:metre:old-dom", "刚发出的消息", "idem-dom-1");
    await app.updateComplete;
    const timeline = app.shadowRoot!.querySelector("metre-timeline") as HTMLElement & {
      items: ReadonlyArray<{ type: string; envelope?: { payload?: { text?: string } } }>;
    };
    expect(timeline.items).toHaveLength(3);
    expect(timeline.items[2]?.envelope?.payload?.text).toBe("刚发出的消息");
  });

  it("forwards model.backgroundJobs to metre-timeline and exposes syncThread for background catch-up", async () => {
    const rpc: ThreadRpc = {
      request: vi.fn(async (method: string, params: Readonly<Record<string, unknown>>) => {
        if (method === "chat.history") {
          return { sessionKey: String(params.sessionKey ?? ""), messages: [] };
        }
        return {
          threadId: String(params.threadId ?? ""),
          mode: "snapshot",
          events: [
            {
              sequence: 1,
              threadId: String(params.threadId ?? ""),
              kind: "assistant_message",
              payload: { role: "assistant", text: `已补齐 ${String(params.threadId ?? "")}` },
            },
          ],
          lastSequence: 1,
          synchronized: true,
        };
      }),
    };
    const app = document.createElement("metre-app") as MetreApp;
    app.model = {
      sessions: [
        { key: "agent:metre:a", label: "A" },
        { key: "agent:metre:b", label: "B" },
      ],
      connection: "connected",
      selectedKey: "agent:metre:a",
      rpc,
      backgroundJobs: [{ jobId: "bg-1", detail: "后台编译", startedAt: 100 }],
    };
    document.body.appendChild(app);
    await app.updateComplete;

    const timeline = app.shadowRoot!.querySelector("metre-timeline") as HTMLElement & {
      backgroundJobs: ReadonlyArray<{ jobId: string }>;
    };
    expect(timeline.backgroundJobs).toEqual([{ jobId: "bg-1", detail: "后台编译", startedAt: 100 }]);

    const syncedB = await app.syncThread("agent:metre:b");
    expect(syncedB).toHaveLength(1);
    expect(
      (syncedB[0] as { type: "event"; envelope: { payload: { text?: string } } }).envelope.payload.text,
    ).toBe("已补齐 agent:metre:b");
  });
});

// K8-3 complete-shell scenario render (this file's own addition): `mw-split-board`
// is the one §5.3 scenario that assembles the genuine `<metre-live-layout>`
// three-column shell (see metre-app.ts's `renderFullShellScenario`) instead of
// the separate `.scenario-*` markup every other scenario still renders.
describe("MetreApp scenario-mode fullShell render (mw-split-board)", () => {
  afterEach(() => {
    document.body.innerHTML = "";
  });

  it("mounts the real three-column shell with sidebar rows, timeline, composer draft, and workbench pane", async () => {
    const snapshot = buildScenarioAppSnapshot(loadScenarioFixture("mw-split-board"));
    const app = document.createElement("metre-app") as MetreApp;
    app.scenarioSnapshot = snapshot;
    document.body.appendChild(app);
    await app.updateComplete;

    // The real shell mounts -- not the separate `.scenario-workbench`/
    // `.scenario-bar` markup the other 11 scenarios still render.
    expect(app.shadowRoot!.querySelector("metre-live-layout")).not.toBeNull();
    expect(app.shadowRoot!.querySelector(".scenario-workbench")).toBeNull();
    expect(app.shadowRoot!.querySelector(".scenario-bar")).toBeNull();

    const sidebar = app.shadowRoot!.querySelector("metre-sidebar-panel");
    expect(sidebar).not.toBeNull();
    expect((sidebar as unknown as { roots: readonly unknown[] }).roots.length).toBeGreaterThan(0);

    const timeline = app.shadowRoot!.querySelector("metre-timeline");
    expect(timeline).not.toBeNull();
    expect((timeline as unknown as { items: readonly unknown[] }).items.length).toBeGreaterThan(0);

    const composer = app.shadowRoot!.querySelector("metre-composer-bar");
    expect(composer).not.toBeNull();
    expect((composer as unknown as { value: string }).value.length).toBeGreaterThan(0);

    // Workbench slot renders the dedicated `renderFullShellSummaryPane` helper,
    // NOT the shared `renderScenarioWorkbenchPane` the narrow/floating
    // `.scenario-workbench` path still uses elsewhere in this file -- that
    // shared helper's two-tab "主对话"/summary switcher defaults to the
    // "主对话" tab, which leaves `<metre-workbench-pane>`'s default slot
    // empty (its content div only paints while a tab is selected -- see
    // that component's `renderBody()`), so every past screenshot of this
    // column was an empty tab shell.
    //
    // VP-BOARD: the slot now mounts the real `<metre-ensemble-board>`
    // skeleton (not bare text), so the presence check is on the board
    // element and its (empty, non-fabricated) model -- `textContent` can't
    // see into the board's own shadow root.
    const workbenchPane = app.shadowRoot!.querySelector("metre-workbench-pane");
    expect(workbenchPane).not.toBeNull();
    const summaryBody = workbenchPane!.querySelector('[data-testid="scenario-summary-body"]');
    expect(summaryBody).not.toBeNull();
    const board = summaryBody!.querySelector("metre-ensemble-board");
    expect(board).not.toBeNull();
    expect(summaryBody!.querySelector("h3, p, button")).toBeNull();
    expect((board as unknown as { model: unknown }).model).toEqual(
      projectLiveEnsembleBoardModel(null),
    );
    await board!.updateComplete;
    expect(
      Array.from(board!.shadowRoot!.querySelectorAll(".stat-label"), (cell) =>
        cell.textContent?.trim(),
      ),
    ).toEqual(["此刻", "奏了多久", "在奏 / 上限", "交回 · 出错"]);
    expect(
      Array.from(board!.shadowRoot!.querySelectorAll(".board-card__title"), (card) =>
        card.textContent?.trim(),
      ),
    ).toEqual(["节目单", "声部", "等你", "小节", "改谱"]);
    // The single active tab is the summary itself -- never a tab that
    // switches back to "主对话", which already owns its own column here.
    expect(workbenchPane!.textContent).not.toContain(snapshot.workbench!.mainDialogTitleZh);
    expect(app.shadowRoot!.querySelector("metre-diff-panel")).toBeNull();
  });
});

describe("MetreApp W10 live compare entry/abort/reset buttons", () => {
  afterEach(() => {
    document.body.innerHTML = "";
  });

  const completedCompareModel: CompareModel = {
    sides: [
      { id: "a", label: "方案一", status: "complete", text: "答案一" },
      { id: "b", label: "方案二", status: "complete", text: "答案二" },
    ],
    resolution: null,
  };

  const twoModelEngineMenuState: EngineMenuState = {
    engines: [
      {
        id: "built-in",
        label: "内置引擎",
        kind: "built-in",
        available: true,
        models: [
          { id: "model-alpha", label: "Model Alpha" },
          { id: "model-beta", label: "Model Beta" },
        ],
      },
    ],
    selectedEngineId: "built-in",
    selectedModelId: "model-alpha",
  };

  const oneModelEngineMenuState: EngineMenuState = {
    engines: [
      {
        id: "built-in",
        label: "内置引擎",
        kind: "built-in",
        available: true,
        models: [{ id: "model-alpha", label: "Model Alpha" }],
      },
    ],
    selectedEngineId: "built-in",
    selectedModelId: "model-alpha",
  };

  it("enables compare-start-btn once a draft is typed and dispatches metre-compare-start with the draft", async () => {
    const app = document.createElement("metre-app") as MetreApp;
    app.model = {
      sessions: [],
      connection: "connected",
      selectedKey: "agent:metre:main",
      engineMenuState: twoModelEngineMenuState,
    };
    document.body.appendChild(app);
    await app.updateComplete;

    const startBtn = () =>
      app.shadowRoot!.querySelector<HTMLButtonElement>('[data-testid="compare-start-btn"]');
    expect(startBtn()).not.toBeNull();
    expect(startBtn()!.disabled).toBe(true);

    const composer = app.shadowRoot!.querySelector("metre-composer-bar")!;
    composer.dispatchEvent(
      new CustomEvent("metre-composer-input", {
        detail: { value: "  比较两种写法  " },
        bubbles: true,
        composed: true,
      }),
    );
    await app.updateComplete;
    expect(startBtn()!.disabled).toBe(false);

    const onStart = vi.fn();
    document.body.addEventListener("metre-compare-start", onStart);
    startBtn()!.click();
    await app.updateComplete;
    document.body.removeEventListener("metre-compare-start", onStart);

    expect(onStart).toHaveBeenCalledTimes(1);
    const event = onStart.mock.calls[0]![0] as CustomEvent;
    expect(event.bubbles).toBe(true);
    expect(event.composed).toBe(true);
    expect(event.detail).toMatchObject({
      sessionKey: "agent:metre:main",
      prompt: "比较两种写法",
    });
    // Mirrors CompareLiveController.startCompare's guard: both models set and distinct.
    const { sideA, sideB } = event.detail as { sideA: { model: unknown }; sideB: { model: unknown } };
    expect(sideA.model).toBe("model-alpha");
    expect(sideB.model).toBe("model-beta");
    expect((composer as unknown as { value: string }).value).toBe("");
  });

  it("keeps compare-start-btn disabled with tooltip when fewer than two distinct models are available", async () => {
    const app = document.createElement("metre-app") as MetreApp;
    app.model = {
      sessions: [],
      connection: "connected",
      selectedKey: "agent:metre:main",
      engineMenuState: oneModelEngineMenuState,
    };
    document.body.appendChild(app);
    await app.updateComplete;

    const startBtn = () =>
      app.shadowRoot!.querySelector<HTMLButtonElement>('[data-testid="compare-start-btn"]');
    expect(startBtn()).not.toBeNull();

    const composer = app.shadowRoot!.querySelector("metre-composer-bar")!;
    composer.dispatchEvent(
      new CustomEvent("metre-composer-input", {
        detail: { value: "比较两种写法" },
        bubbles: true,
        composed: true,
      }),
    );
    await app.updateComplete;

    expect(startBtn()!.disabled).toBe(true);
    expect(startBtn()!.title).toContain("两个可用模型");

    const onStart = vi.fn();
    document.body.addEventListener("metre-compare-start", onStart);
    startBtn()!.click();
    await app.updateComplete;
    document.body.removeEventListener("metre-compare-start", onStart);

    expect(onStart).not.toHaveBeenCalled();
  });

  it("renders compare-abort-btn while compareActive and dispatches metre-compare-abort", async () => {
    const app = document.createElement("metre-app") as MetreApp;
    const model = {
      sessions: [],
      connection: "connected" as const,
      selectedKey: "agent:metre:main",
      compareActive: true,
    };
    app.model = model;
    document.body.appendChild(app);
    await app.updateComplete;

    expect(app.shadowRoot!.querySelector('[data-testid="compare-start-btn"]')).toBeNull();
    const abortBtn = app.shadowRoot!.querySelector<HTMLButtonElement>('[data-testid="compare-abort-btn"]');
    expect(abortBtn).not.toBeNull();

    const onAbort = vi.fn();
    app.addEventListener("metre-compare-abort", onAbort);
    abortBtn!.click();
    expect(onAbort).toHaveBeenCalledTimes(1);
  });

  it("renders compare-reset-btn inside .live-compare-dock once compare is done and dispatches metre-compare-reset", async () => {
    const app = document.createElement("metre-app") as MetreApp;
    const model = {
      sessions: [],
      connection: "connected" as const,
      selectedKey: "agent:metre:main",
      compareModel: completedCompareModel,
      compareActive: false,
    };
    app.model = model;
    document.body.appendChild(app);
    await app.updateComplete;

    expect(app.shadowRoot!.querySelector('[data-testid="compare-abort-btn"]')).toBeNull();
    const resetBtn = app.shadowRoot!.querySelector<HTMLButtonElement>(
      '.live-compare-dock [data-testid="compare-reset-btn"]',
    );
    expect(resetBtn).not.toBeNull();

    const onReset = vi.fn();
    app.addEventListener("metre-compare-reset", onReset);
    resetBtn!.click();
    expect(onReset).toHaveBeenCalledTimes(1);
  });
});

it("waits for the trailing replay when reconnect overlaps an existing sync", async () => {
  let finishFirst!: (value: unknown) => void;
  let finishTrailing!: (value: unknown) => void;
  const first = new Promise<unknown>((resolve) => { finishFirst = resolve; });
  const trailing = new Promise<unknown>((resolve) => { finishTrailing = resolve; });
  let reads = 0;
  const bridge = new MetreThreadBridge({
    rpc: {
      async request(method) {
        if (method !== "thread.events.replay") {
          return { messages: [] };
        }
        return ++reads === 1 ? first : trailing;
      },
    },
  });
  const initial = bridge.sync(THREAD_ID);
  await vi.waitFor(() => expect(reads).toBe(1));
  const reconnect = bridge.handleConnectionRestored(THREAD_ID);
  await new Promise((resolve) => { setTimeout(resolve, 0); });
  finishFirst({ threadId: THREAD_ID, mode: "snapshot", events: [envelope(1)], lastSequence: 1, synchronized: true });
  await vi.waitFor(() => expect(reads).toBe(2));
  finishTrailing({ threadId: THREAD_ID, mode: "delta", events: [envelope(2)], lastSequence: 2, synchronized: true });
  expect((await reconnect).map((item) => item.sequence)).toEqual([1, 2]);
  await initial;
});
