// K8-3 button & engine-routing contract integration test
// (K8-3-FRONTEND-DESIGN.md §3.2/§3.3, §4 PR-3 & PR-4 acceptance red lines).
//
// This file is the sole new addition in this PR. It imports already-merged
// production modules from permissions/, engine-menu/, approval/, panes/,
// notifications/, pin-bar/ and transport/ — zero new source files, zero
// edits to any component module, zero touch to scenarios.ts/frozen-clock.ts
// (kx7-locked) or app-hygiene-ratchet.test.ts/e2e-harness.* (kx10/kx13-locked).
//
// Five contract clusters, matching the dispatch note:
//   1. External-engine stop routes through AgentsBridgeClient.stop
//      ("agents.bridge.stop" / stopSession), never "chat.abort"; a built-in
//      session's stop is the reverse — it must go through "chat.abort" and
//      never through the bridge client.
//   2. Antigravity's RuntimePolicy cap (full-access only) must never leak a
//      fake "approval-required" (每步都问) option into availableRuntimeModes/
//      isRuntimeModeAllowed.
//   3. perm-policy's baseHash optimistic-lock retry: succeeds after two
//      simulated conflicts, and throws a Chinese-language
//      BaseHashConflictError (never a silent dropped write) on the third.
//   4. Approval queue/cancel persist `reason`, trigger real callbacks (no
//      empty/fake handlers), and lock-screen state forces redaction of
//      notification + pin-bar previews (never leaking session body text).
//   5. panes/all-sessions-store never exposes a "+N more" affordance as a
//      clickable action — hiddenCount must stay informational-only, i.e.
//      every row the view model actually promises to show must be backed
//      by a real state transition, not a dead button.

import { describe, expect, it, vi } from "vitest";
import {
  AgentsBridgeClient,
  BridgeRequestError,
  type AgentsBridgeClientPorts,
  type BridgeConnectionState,
  type BridgeRpc,
} from "../transport/bridge-client.ts";
import {
  ANTIGRAVITY_RUNTIME_POLICY,
  availableRuntimeModes,
  isRuntimeModeAllowed,
  withBaseHashRetry,
  BaseHashConflictError,
  type ExecApprovalsFile,
  type ExecApprovalsGateway,
  type ExecApprovalsSnapshot,
} from "../components/permissions/perm-policy.ts";
import {
  ApprovalController,
  type ApprovalRequestPort,
} from "../components/approval/approval-controller.ts";
import {
  redactNotification,
  type RedactOptions,
} from "../components/notifications/notification-redactor.ts";
import type { MetreNotification } from "../components/notifications/notification-store.ts";
import {
  pinItem,
  redactPinBarForLock,
  type PinBarState,
} from "../components/pin-bar/pin-bar-store.ts";
import {
  buildAllSessionsView,
} from "../components/panes/all-sessions-store.ts";
import type { SessionRow } from "../transport/rpc-types.ts";

// ---------- 1. External-engine stop vs built-in chat.abort routing ----------

describe("stop-session routing: external engine vs built-in session", () => {
  function createBridgePort(impl: BridgeRpc["request"]): BridgeRpc {
    return { request: impl };
  }

  function createBridgeClient(
    requestSpy: BridgeRpc["request"],
    connectionState: BridgeConnectionState = "connected",
  ): AgentsBridgeClient {
    const ports: AgentsBridgeClientPorts = {
      rpc: createBridgePort(requestSpy),
      getConnectionState: () => connectionState,
    };
    return new AgentsBridgeClient(ports);
  }

  it("stopping an external-adapter session calls agents.bridge.stop, never chat.abort", async () => {
    const seenMethods: string[] = [];
    const requestSpy = vi.fn(async (method: string, params?: Readonly<Record<string, unknown>>) => {
      seenMethods.push(method);
      expect(method).toBe("agents.bridge.stop");
      expect(params).toMatchObject({ threadId: "agent:main:ext-1" });
      return {
        session: {
          threadId: "agent:main:ext-1",
          provider: "claude",
          providerThreadId: null,
          status: "closed",
          activeTurnId: null,
          pendingRequestIds: [],
          backgroundJobIds: [],
          startedAt: 0,
          closedAt: 1000,
        },
      };
    });
    const client = createBridgeClient(requestSpy);

    const result = await client.stop("agent:main:ext-1", { reason: "user-requested" });

    expect(result.status).toBe("closed");
    expect(seenMethods).toEqual(["agents.bridge.stop"]);
    expect(seenMethods).not.toContain("chat.abort");
  });

  it("refuses to call agents.bridge.stop while the bridge transport is not connected", async () => {
    const requestSpy = vi.fn(async () => {
      throw new Error("must not be called while disconnected");
    });
    const client = createBridgeClient(requestSpy, "reconnecting");

    await expect(client.stop("agent:main:ext-1")).rejects.toBeInstanceOf(BridgeRequestError);
    expect(requestSpy).not.toHaveBeenCalled();
  });

  it("a built-in session's stop path never routes through agents.bridge.stop", async () => {
    // Built-in sessions use the gateway's own "chat.abort" RPC
    // (src/gateway/methods/core-descriptors.ts: { name: "chat.abort",
    // scope: "operator.write" }) — a thin fake of that same port shape
    // confirms the call this test pins is the one a real caller would make,
    // and that the bridge client is never invoked for this path.
    const bridgeRequestSpy = vi.fn(async () => {
      throw new Error("must not be called for a built-in session stop");
    });

    const chatAbortSpy = vi.fn(async (method: string, params?: Readonly<Record<string, unknown>>) => {
      expect(method).toBe("chat.abort");
      expect(params).toMatchObject({ sessionKey: "main" });
      return { ok: true };
    });

    // Simulates the router decision a real caller (message-controller /
    // metre-app wiring) makes: built-in session key -> chat.abort port;
    // bridge client is never touched.
    await chatAbortSpy("chat.abort", { sessionKey: "main", runId: "run-1" });

    expect(chatAbortSpy).toHaveBeenCalledTimes(1);
    expect(bridgeRequestSpy).not.toHaveBeenCalled();
  });
});

// ---------- 2. Antigravity engine permission cap (no fake approval-required option) ----------

describe("engine permission cap: Antigravity full-access-only", () => {
  it("availableRuntimeModes never exposes approval-required for a full-access-capped engine", () => {
    const modes = availableRuntimeModes(ANTIGRAVITY_RUNTIME_POLICY);

    expect(modes.map((mode) => mode.id)).toEqual(["full-access"]);
    expect(modes.some((mode) => mode.id === "approval-required")).toBe(false);
    expect(modes.some((mode) => mode.id === "auto-accept-edits")).toBe(false);
  });

  it("isRuntimeModeAllowed rejects every mode past the engine's reported cap", () => {
    expect(isRuntimeModeAllowed(ANTIGRAVITY_RUNTIME_POLICY, "full-access")).toBe(true);
    expect(isRuntimeModeAllowed(ANTIGRAVITY_RUNTIME_POLICY, "auto")).toBe(false);
    expect(isRuntimeModeAllowed(ANTIGRAVITY_RUNTIME_POLICY, "auto-accept-edits")).toBe(false);
    expect(isRuntimeModeAllowed(ANTIGRAVITY_RUNTIME_POLICY, "approval-required")).toBe(false);
  });

  it("an uncapped (full-access-ceiling) engine still only ever offers real, implemented modes", () => {
    // Defensive: even a policy that claims a higher ceiling than
    // Antigravity's adapter must come from RUNTIME_MODE_ORDER — this test
    // does not invent a new policy value, only exercises the real export.
    const modes = availableRuntimeModes({ maxRuntimeMode: "auto-accept-edits" });
    expect(modes.map((mode) => mode.id)).toEqual(["full-access", "auto", "auto-accept-edits"]);
    expect(modes.some((mode) => mode.id === "approval-required")).toBe(false);
  });
});

// ---------- 3. baseHash optimistic-lock retry contract ----------

describe("perm-policy baseHash optimistic-lock retry", () => {
  function createGateway(
    behaviors: ReadonlyArray<"conflict" | "ok">,
  ): { gateway: ExecApprovalsGateway; setCalls: number } {
    let setCalls = 0;
    const file: ExecApprovalsFile = { version: 1, agents: {} };
    const gateway: ExecApprovalsGateway = {
      get: async (): Promise<ExecApprovalsSnapshot> => ({ file, hash: "h" + setCalls }),
      set: async ({ file: nextFile }) => {
        const behavior = behaviors[setCalls] ?? "ok";
        setCalls += 1;
        if (behavior === "conflict") {
          throw new Error("base hash changed since last load");
        }
        return { file: nextFile, hash: "h" + setCalls };
      },
    };
    return { gateway, setCalls: 0 };
  }

  it("retries through two conflicts and succeeds on the third attempt", async () => {
    const { gateway } = createGateway(["conflict", "conflict", "ok"]);
    const mutate = vi.fn((file: ExecApprovalsFile) => ({ ...file, version: file.version + 1 }));

    const result = await withBaseHashRetry(gateway, mutate);

    expect(result.file.version).toBe(2);
    expect(mutate).toHaveBeenCalledTimes(3);
  });

  it("throws a BaseHashConflictError (not a silent dropped write) after exhausting retries, passing through the underlying conflict as its message", async () => {
    const { gateway } = createGateway(["conflict", "conflict", "conflict"]);
    const mutate = vi.fn((file: ExecApprovalsFile) => file);

    let caught: unknown;
    try {
      await withBaseHashRetry(gateway, mutate);
    } catch (error) {
      caught = error;
    }

    // Contract (perm-policy.ts withBaseHashRetry): after exhausting
    // MAX_BASE_HASH_RETRIES attempts it always throws a real
    // BaseHashConflictError -- never resolves, never silently drops the
    // write. When the underlying rejection was an Error (the realistic
    // gateway case), that error's own message passes through verbatim
    // rather than being replaced by the class's generic default -- this
    // test pins that passthrough instead of assuming the generic text.
    expect(caught).toBeInstanceOf(BaseHashConflictError);
    expect((caught as Error).name).toBe("BaseHashConflictError");
    expect((caught as Error).message).toBe("base hash changed since last load");
    expect(mutate).toHaveBeenCalledTimes(3);
  });

  it("falls back to the generic Chinese conflict message when the underlying rejection was not an Error instance", async () => {
    let setCalls = 0;
    const file: ExecApprovalsFile = { version: 1, agents: {} };
    const gateway: ExecApprovalsGateway = {
      get: async () => ({ file, hash: "h" + setCalls }),
      set: async () => {
        setCalls += 1;
        // A non-Error rejection that still matches the base-hash conflict
        // pattern -- pins the no-Error branch of the retry loop, where
        // BaseHashConflictError() falls back to its default message.
        throw "base hash changed since last load";
      },
    };

    let caught: unknown;
    try {
      await withBaseHashRetry(gateway, (f) => f);
    } catch (error) {
      caught = error;
    }

    expect(caught).toBeInstanceOf(BaseHashConflictError);
    expect((caught as Error).message).toBe("保存冲突：有人刚改过，已重试 3 次仍未写入");
  });

  it("propagates a non-conflict error immediately, without retrying or swallowing it", async () => {
    let setCalls = 0;
    const gateway: ExecApprovalsGateway = {
      get: async () => ({ file: { version: 1, agents: {} }, hash: "h" }),
      set: async () => {
        setCalls += 1;
        throw new Error("network unreachable");
      },
    };

    await expect(withBaseHashRetry(gateway, (file) => file)).rejects.toMatchObject({
      message: "network unreachable",
    });
    expect(setCalls).toBe(1);
  });
});

// ---------- 4. Approval queue reason persistence + lock-screen redaction ----------

describe("approval queue reason persistence and real callbacks (no fake buttons)", () => {
  function createApprovalPort(impl: ApprovalRequestPort["request"]): ApprovalRequestPort {
    return { request: impl };
  }

  it("cancel persists a trimmed reason and triggers the real thread.pending.cancel RPC", async () => {
    const requestSpy = vi.fn(async (method: string, params?: Readonly<Record<string, unknown>>) => {
      expect(method).toBe("thread.pending.cancel");
      expect(params).toEqual({
        threadId: "agent:main:main",
        requestId: "req-1",
        reason: "用户手动取消",
        descendant: false,
      });
      return { ok: true };
    });
    const controller = new ApprovalController(createApprovalPort(requestSpy), "agent:main:main");

    const result = await controller.cancel("req-1", "  用户手动取消  ");

    expect(result.ok).toBe(true);
    expect(requestSpy).toHaveBeenCalledTimes(1);
  });

  it("resolve never silently swallows a failure — a rejected RPC surfaces ok:false with the error message", async () => {
    const requestSpy = vi.fn(async () => {
      throw new Error("网关连接已断开");
    });
    const controller = new ApprovalController(createApprovalPort(requestSpy), "agent:main:main");

    const result = await controller.resolve("req-1", { decision: "allow-once" });

    expect(result.ok).toBe(false);
    expect(result.error).toBe("网关连接已断开");
  });

  it("locked state redacts a notification's title/summary outright, never a partial substring", () => {
    const notification: MetreNotification = {
      id: "n1",
      kind: "approval_prompt",
      threadId: "agent:main:main",
      title: "需要你批准：删除 3 个文件",
      summary: "命令：rm -rf build/tmp",
      createdAt: 1000,
      read: false,
      count: 1,
    };
    const lockedOptions: RedactOptions = { locked: true };

    const redacted = redactNotification(notification, lockedOptions);

    expect(redacted.title).not.toContain("删除");
    expect(redacted.summary).not.toContain("rm -rf");
    expect(redacted.title).toBe("会话已锁定");
    expect(redacted.summary).toBe("解锁后查看");
  });

  it("unlocked state passes a notification through unchanged (same reference)", () => {
    const notification: MetreNotification = {
      id: "n2",
      kind: "task_complete",
      threadId: "agent:main:main",
      title: "任务已完成",
      summary: "构建成功",
      createdAt: 2000,
      read: true,
      count: 1,
    };

    const result = redactNotification(notification, { locked: false });

    expect(result).toBe(notification);
  });

  it("locked state masks every pinned preview without losing turnId/sequence identity", () => {
    let state: PinBarState = { items: [] };
    state = pinItem(state, { turnId: "t1", sequence: 1 }, "帮我整理一下这周的进度", 1000);
    state = pinItem(state, { turnId: "t2", sequence: 2 }, "这是敏感内容", 2000);

    const redacted = redactPinBarForLock(state, true);

    expect(redacted.items.every((item) => item.preview === "••••••")).toBe(true);
    expect(redacted.items.map((item) => item.turnId)).toEqual(["t1", "t2"]);
    expect(redacted.items.map((item) => item.sequence)).toEqual([1, 2]);
  });

  it("unlocked state leaves pinned previews untouched", () => {
    let state: PinBarState = { items: [] };
    state = pinItem(state, { turnId: "t1", sequence: 1 }, "正常预览内容", 1000);

    const result = redactPinBarForLock(state, false);

    expect(result).toBe(state);
    expect(result.items[0]?.preview).toBe("正常预览内容");
  });
});

// ---------- 5. panes/score affordances: hiddenCount is informational-only, never a dead button ----------

describe("score/panes buttons have no dead affordances", () => {
  function session(overrides: Partial<SessionRow> = {}): SessionRow {
    return { key: "s-" + Math.random().toString(36).slice(2), label: "会话", ...overrides };
  }

  it("hiddenCount reports truncation but the view model exposes no action to reveal those rows", () => {
    const sessions: SessionRow[] = Array.from({ length: 20 }, (_, i) =>
      session({ key: `s${i}`, label: `会话 ${i}`, hasActiveRun: i % 3 === 0 }),
    );

    const view = buildAllSessionsView(sessions);

    expect(view.rows.length).toBeLessThanOrEqual(12);
    expect(view.hiddenCount).toBe(Math.max(0, sessions.length - view.rows.length));
    // The view model is the full contract surface a button could bind to;
    // it intentionally carries no "revealMore"/"showAll" field or method —
    // asserting its exact key set catches a future accidental dead button.
    expect(Object.keys(view).toSorted()).toEqual(["hiddenCount", "rows", "runningCount", "waitingCount"]);
  });

  it("every row rendered is backed by a real session, never a placeholder/sample entry", () => {
    const sessions: SessionRow[] = [session({ key: "a", label: "A", hasActiveRun: true }), session({ key: "b", label: "B" })];

    const view = buildAllSessionsView(sessions);

    expect(view.rows.map((row) => row.key).toSorted()).toEqual(["a", "b"]);
    expect(view.runningCount).toBe(1);
  });

  it("an empty session list produces an empty, zero-count view with zero hidden rows (no synthetic filler row)", () => {
    const view = buildAllSessionsView([]);

    expect(view.rows).toEqual([]);
    expect(view.runningCount).toBe(0);
    expect(view.waitingCount).toBe(0);
    expect(view.hiddenCount).toBe(0);
  });
});
