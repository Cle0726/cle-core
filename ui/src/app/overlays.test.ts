// Control UI tests cover application-owned overlay races.
import { describe, expect, it, vi } from "vitest";
import type { GatewayBrowserClient, GatewayEventFrame } from "../api/gateway.ts";
import type { ApplicationGateway, ApplicationGatewaySnapshot } from "./gateway.ts";
import { createApplicationOverlays } from "./overlays.ts";

type RequestFn = (method: string, params?: unknown) => Promise<unknown>;

function deferred<T = unknown>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, reject, resolve };
}

function approval(id: string, createdAtMs: number) {
  return {
    id,
    createdAtMs,
    expiresAtMs: Date.now() + 60_000,
    request: { command: `echo ${id}` },
  };
}

function createGatewayHarness(initialClient: GatewayBrowserClient) {
  let snapshot: ApplicationGatewaySnapshot = {
    assistantAgentId: "main",
    client: initialClient,
    connected: true,
    reconnecting: false,
    hello: null,
    lastError: null,
    lastErrorCode: null,
    sessionKey: "main",
  };
  const snapshotListeners = new Set<(next: ApplicationGatewaySnapshot) => void>();
  const eventListeners = new Set<(event: GatewayEventFrame) => void>();
  const gateway = {
    get snapshot() {
      return snapshot;
    },
    connection: { gatewayUrl: "ws://gateway.test", password: "", token: "" },
    eventLog: [],
    connect() {},
    setSessionKey() {},
    start() {},
    stop() {},
    subscribe(listener: (next: ApplicationGatewaySnapshot) => void) {
      snapshotListeners.add(listener);
      return () => snapshotListeners.delete(listener);
    },
    subscribeEventLog() {
      return () => {};
    },
    subscribeEvents(listener: (event: GatewayEventFrame) => void) {
      eventListeners.add(listener);
      return () => eventListeners.delete(listener);
    },
  } satisfies ApplicationGateway;
  return {
    emitApproval(id: string, createdAtMs: number) {
      const event: GatewayEventFrame = {
        event: "exec.approval.requested",
        payload: approval(id, createdAtMs),
        type: "event",
      };
      for (const listener of eventListeners) {
        listener(event);
      }
    },
    gateway,
    update(next: Partial<ApplicationGatewaySnapshot>) {
      snapshot = { ...snapshot, ...next };
      for (const listener of snapshotListeners) {
        listener(snapshot);
      }
    },
  };
}

function client(request: RequestFn): GatewayBrowserClient {
  return { request } as unknown as GatewayBrowserClient;
}

describe("application approval overlays", () => {
  it("does not attach an older resolve failure to a newer approval", async () => {
    const resolveAttempt = deferred();
    const request = vi.fn<RequestFn>((method) =>
      method.endsWith(".list") ? Promise.resolve([]) : resolveAttempt.promise,
    );
    const harness = createGatewayHarness(client(request));
    const overlays = createApplicationOverlays(harness.gateway);

    harness.emitApproval("approval-active", 1_000);
    const decision = overlays.decideApproval("allow-once");
    harness.emitApproval("approval-newer", 2_000);
    resolveAttempt.reject(new Error("gateway unavailable"));
    await decision;

    expect(overlays.snapshot.approvalQueue.map((entry) => entry.id)).toEqual([
      "approval-newer",
      "approval-active",
    ]);
    expect(overlays.snapshot.approvalError).toBeNull();
    expect(overlays.snapshot.approvalBusy).toBe(false);
    overlays.dispose();
  });

  it("does not release a new client's busy state when an old resolve settles", async () => {
    const oldResolve = deferred();
    const oldRequest = vi.fn<RequestFn>((method) =>
      method.endsWith(".list") ? Promise.resolve([]) : oldResolve.promise,
    );
    const harness = createGatewayHarness(client(oldRequest));
    const overlays = createApplicationOverlays(harness.gateway);

    harness.emitApproval("approval-old", 1_000);
    const oldDecision = overlays.decideApproval("allow-once");
    harness.update({ client: null, connected: false });

    const newResolve = deferred();
    const newClient = client((method) =>
      method.endsWith(".list") ? Promise.resolve([]) : newResolve.promise,
    );
    harness.update({ client: newClient, connected: true });
    await Promise.resolve();
    harness.emitApproval("approval-new", 2_000);
    const newDecision = overlays.decideApproval("deny");
    expect(overlays.snapshot.approvalBusy).toBe(true);

    oldResolve.reject(new Error("gateway client stopped"));
    await oldDecision;
    expect(overlays.snapshot.approvalBusy).toBe(true);
    expect(overlays.snapshot.approvalError).toBeNull();

    newResolve.resolve({ ok: true });
    await newDecision;
    expect(overlays.snapshot.approvalBusy).toBe(false);
    expect(overlays.snapshot.approvalQueue).toEqual([]);
    overlays.dispose();
  });
});

describe("application approval overlays: resolve one queued item by id", () => {
  it("resolves the named item only and leaves the active prompt alone", async () => {
    const request = vi.fn<RequestFn>((method) =>
      method.endsWith(".list")
        ? Promise.resolve([])
        : method === "exec.approval.resolve"
          ? Promise.reject(new Error("gateway unavailable"))
          : Promise.resolve({ ok: true }),
    );
    const harness = createGatewayHarness(client(request));
    const overlays = createApplicationOverlays(harness.gateway);
    harness.emitApproval("approval-a", 1_000);
    harness.emitApproval("approval-b", 2_000);
    const activeId = overlays.snapshot.approvalQueue[0]?.id;
    const otherId = overlays.snapshot.approvalQueue[1]?.id ?? "";

    // The active prompt's own decision fails and keeps its error.
    await overlays.decideApproval("allow-once");
    expect(overlays.snapshot.approvalError).toContain("gateway unavailable");

    request.mockImplementation((method) =>
      method.endsWith(".list") ? Promise.resolve([]) : Promise.resolve({ ok: true }),
    );
    await overlays.decideApprovalFor(otherId, "deny");

    expect(request).toHaveBeenLastCalledWith("exec.approval.resolve", {
      id: otherId,
      decision: "deny",
    });
    expect(overlays.snapshot.approvalQueue.map((entry) => entry.id)).toEqual([activeId]);
    expect(overlays.snapshot.approvalError).toContain("gateway unavailable");
    expect(overlays.snapshot.approvalBusy).toBe(false);
    overlays.dispose();
  });

  it("rejects with the gateway error and keeps the item queued", async () => {
    const request = vi.fn<RequestFn>((method) =>
      method.endsWith(".list")
        ? Promise.resolve([])
        : Promise.reject(new Error("gateway unavailable")),
    );
    const harness = createGatewayHarness(client(request));
    const overlays = createApplicationOverlays(harness.gateway);
    harness.emitApproval("approval-a", 1_000);
    harness.emitApproval("approval-b", 2_000);

    await expect(overlays.decideApprovalFor("approval-a", "allow-once")).rejects.toThrow(
      "gateway unavailable",
    );
    expect(overlays.snapshot.approvalQueue.map((entry) => entry.id).toSorted()).toEqual([
      "approval-a",
      "approval-b",
    ]);
    expect(overlays.snapshot.approvalError).toBeNull();
    overlays.dispose();
  });

  it("drops an item resolved elsewhere and re-syncs the list", async () => {
    const request = vi.fn<RequestFn>((method) =>
      method.endsWith(".list")
        ? Promise.resolve([])
        : Promise.reject(new Error("unknown or expired approval id")),
    );
    const harness = createGatewayHarness(client(request));
    const overlays = createApplicationOverlays(harness.gateway);
    harness.emitApproval("approval-a", 1_000);
    harness.emitApproval("approval-b", 2_000);
    request.mockClear();

    await overlays.decideApprovalFor("approval-a", "deny");

    expect(overlays.snapshot.approvalQueue.map((entry) => entry.id)).not.toContain("approval-a");
    expect(request.mock.calls.some(([method]) => method.endsWith(".list"))).toBe(true);
    overlays.dispose();
  });

  it("ignores an id that is not queued", async () => {
    const request = vi.fn<RequestFn>(() => Promise.resolve([]));
    const harness = createGatewayHarness(client(request));
    const overlays = createApplicationOverlays(harness.gateway);
    request.mockClear();
    await overlays.decideApprovalFor("missing", "deny");
    expect(request).not.toHaveBeenCalled();
    overlays.dispose();
  });
});

describe("application update overlays", () => {
  it("surfaces a coalesced restart while reconnect verification remains active", async () => {
    const request = vi.fn<RequestFn>().mockResolvedValue({
      ok: true,
      restart: { coalesced: true },
      result: { status: "ok", after: { version: "2.0.0" } },
    });
    const harness = createGatewayHarness(client(request));
    const overlays = createApplicationOverlays(harness.gateway);

    await overlays.runUpdate();

    expect(request).toHaveBeenCalledWith("update.run", {});
    expect(overlays.snapshot.updateStatusBanner).toEqual({
      tone: "info",
      text: "Update installed. A gateway restart is already in progress; status will refresh after it reconnects.",
    });
    expect(overlays.snapshot.updateRunning).toBe(false);
    overlays.dispose();
  });
});
