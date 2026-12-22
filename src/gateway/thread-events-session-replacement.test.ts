import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createEmptyPluginRegistry } from "../plugins/registry.js";
import { agentHandlers } from "./server-methods/agent.js";
import { sessionsHandlers } from "./server-methods/sessions.js";
import { createThreadEventsHandlers } from "./server-methods/thread-events.js";
import { createGatewayRuntimeState } from "./server-runtime-state.js";
import type { GatewayWsClient } from "./server/ws-types.js";
import { emitGatewaySessionEndPluginHook } from "./session-reset-service.js";
import {
  getDefaultThreadEventsSubsystem,
  resetDefaultThreadEventsSubsystemForTests,
  type ThreadEventsSubsystem,
} from "./thread-events-subsystem.js";

const compactEmbeddedAgentSession = vi.hoisted(() => vi.fn());
vi.mock("../agents/embedded-agent-runner/compact.queued.js", () => ({
  compactEmbeddedAgentSession,
}));

const testRuntimeConfig = vi.hoisted(() => ({ current: {} as Record<string, unknown> }));
vi.mock("../config/io.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../config/io.js")>();
  return {
    ...actual,
    getRuntimeConfig: () => testRuntimeConfig.current,
    loadConfig: () => testRuntimeConfig.current,
  };
});

function invokeReplay(subsystem: ThreadEventsSubsystem, threadId: string, afterSequence?: number) {
  const handler = createThreadEventsHandlers(subsystem)["thread.events.replay"];
  let captured: unknown;
  handler({
    req: { type: "req", id: "replay", method: "thread.events.replay", params: {} },
    params: afterSequence === undefined ? { threadId } : { threadId, afterSequence },
    client: null,
    isWebchatConnect: () => false,
    respond: (_ok: boolean, payload?: unknown) => {
      captured = payload;
    },
    context: {} as never,
  });
  return captured as {
    threadId: string;
    events: Array<{ sequence: number; kind: string; payload: Record<string, unknown> }>;
    latestSequence: number;
  };
}

async function writeCompactFixture(tmpDir: string) {
  const transcriptPath = path.join(tmpDir, "sess-compact-1.jsonl");
  const storePath = path.join(tmpDir, "sessions.json");
  const lines = [
    { type: "session", version: 1, id: "sess-compact-1" },
    { type: "message", role: "user", text: "m1" },
    { type: "message", role: "user", text: "m2" },
    { type: "message", role: "user", text: "m3" },
  ];
  await fs.writeFile(transcriptPath, lines.map((l) => JSON.stringify(l)).join("\n") + "\n");
  await fs.writeFile(
    storePath,
    JSON.stringify({
      "agent:main:main": {
        sessionId: "sess-compact-1",
        updatedAt: Date.now(),
        sessionFile: transcriptPath,
      },
    }),
  );
  return { storePath, transcriptPath };
}

function buildCompactContext(storePath: string) {
  return {
    broadcast: vi.fn(),
    broadcastToConnIds: vi.fn(),
    getSessionEventSubscriberConnIds: () => new Set(["conn-1"]),
    loadGatewayModelCatalog: async () => ({ providers: [] }),
    getRuntimeConfig: () => ({ session: { store: storePath } }),
  } as never;
}

describe("thread events: session replacement", () => {
  let tmpDir: string;

  beforeEach(async () => {
    resetDefaultThreadEventsSubsystemForTests();
    testRuntimeConfig.current = {};
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "cle-k8-1-session-replace-"));
  });

  afterEach(async () => {
    resetDefaultThreadEventsSubsystemForTests();
    testRuntimeConfig.current = {};
    await fs.rm(tmpDir, { recursive: true, force: true });
  });

  it("sessions.compact emits a session_replaced event only when compaction actually happens", async () => {
    const { storePath } = await writeCompactFixture(tmpDir);
    testRuntimeConfig.current = { session: { store: storePath } };
    const respond = vi.fn();
    await sessionsHandlers["sessions.compact"]({
      req: {} as never,
      params: { key: "agent:main:main", maxLines: 1 },
      respond,
      context: buildCompactContext(storePath),
      client: null,
      isWebchatConnect: () => false,
    });

    expect(respond).toHaveBeenCalledWith(
      true,
      expect.objectContaining({ ok: true, compacted: true }),
      undefined,
    );

    const afterFirst =
      getDefaultThreadEventsSubsystem().events.replayAfter("agent:main:main").events;
    const replaced = afterFirst.filter((e) => e.kind === "session_replaced");
    expect(replaced).toHaveLength(1);
    expect(replaced[0]?.payload).toMatchObject({
      reason: "compaction",
      previousSessionKey: "sess-compact-1",
    });

    const respond2 = vi.fn();
    await sessionsHandlers["sessions.compact"]({
      req: {} as never,
      params: { key: "agent:main:main", maxLines: 50 },
      respond: respond2,
      context: buildCompactContext(storePath),
      client: null,
      isWebchatConnect: () => false,
    });
    expect(respond2).toHaveBeenCalledWith(
      true,
      expect.objectContaining({ ok: true, compacted: false }),
      undefined,
    );
    const afterSecond =
      getDefaultThreadEventsSubsystem().events.replayAfter("agent:main:main").events;
    expect(afterSecond.filter((e) => e.kind === "session_replaced")).toHaveLength(1);
  });

  it("daily rollover emits a midnight_rollover session_replaced event", async () => {
    await emitGatewaySessionEndPluginHook({
      cfg: {},
      sessionKey: "agent:main:main",
      sessionId: "sess-day-1",
      storePath: "/tmp/s.json",
      reason: "daily",
      nextSessionId: "sess-day-2",
    } as never);

    const replay = invokeReplay(getDefaultThreadEventsSubsystem(), "agent:main:main");
    const replaced = replay.events.filter((e) => e.kind === "session_replaced");
    expect(replaced).toHaveLength(1);
    expect(replaced[0]?.payload).toMatchObject({
      reason: "midnight_rollover",
      previousSessionKey: "sess-day-1",
      newSessionKey: "sess-day-2",
    });
  });

  it("new/reset emit new_session session_replaced events; other reasons emit none", async () => {
    await emitGatewaySessionEndPluginHook({
      cfg: {},
      sessionKey: "agent:main:main",
      sessionId: "sess-1",
      storePath: "/tmp/s.json",
      reason: "new",
      nextSessionId: "sess-2",
    } as never);
    await emitGatewaySessionEndPluginHook({
      cfg: {},
      sessionKey: "agent:main:main",
      sessionId: "sess-2",
      storePath: "/tmp/s.json",
      reason: "reset",
      nextSessionId: "sess-3",
    } as never);

    const replay = invokeReplay(getDefaultThreadEventsSubsystem(), "agent:main:main");
    const replaced = replay.events.filter((e) => e.kind === "session_replaced");
    expect(replaced).toHaveLength(2);
    expect(replaced.every((e) => e.payload.reason === "new_session")).toBe(true);
    expect(replaced.map((e) => e.sequence)).toEqual([1, 2]);

    for (const reason of ["deleted", "shutdown", "idle", "unknown"] as const) {
      await emitGatewaySessionEndPluginHook({
        cfg: {},
        sessionKey: "agent:main:main",
        sessionId: "sess-x",
        storePath: "/tmp/s.json",
        reason,
        nextSessionId: "sess-y",
      } as never);
    }
    const replayAfterOthers = invokeReplay(getDefaultThreadEventsSubsystem(), "agent:main:main");
    expect(replayAfterOthers.events.filter((e) => e.kind === "session_replaced")).toHaveLength(2);
  });

  it.each(["new", "reset"] as const)(
    "sessions.reset (%s) persists one replacement and replays its new id",
    async (reason) => {
      const key = "agent:main:main";
      const storePath = path.join(tmpDir, "sessions.json");
      await fs.writeFile(
        storePath,
        JSON.stringify({ [key]: { sessionId: "sess-before-reset", updatedAt: Date.now() } }),
      );
      testRuntimeConfig.current = { session: { store: storePath } };
      const respond = vi.fn();

      await sessionsHandlers["sessions.reset"]({
        req: { type: "req", id: reason, method: "sessions.reset" },
        params: { key, reason },
        respond,
        context: { getSessionEventSubscriberConnIds: () => new Set() } as never,
        client: null,
        isWebchatConnect: () => false,
      });

      const stored = JSON.parse(await fs.readFile(storePath, "utf8"));
      const sessionId: string = stored[key].sessionId;
      expect(sessionId).toEqual(expect.any(String));
      expect(sessionId).not.toBe("");
      expect(sessionId).not.toBe("sess-before-reset");
      expect(respond).toHaveBeenCalledWith(
        true,
        expect.objectContaining({ ok: true, key, entry: expect.objectContaining({ sessionId }) }),
        undefined,
      );

      const replay = invokeReplay(getDefaultThreadEventsSubsystem(), key);
      expect(replay.events.filter((event) => event.kind === "session_replaced")).toMatchObject([
        {
          payload: {
            reason: "new_session",
            previousSessionKey: "sess-before-reset",
            newSessionKey: sessionId,
          },
        },
      ]);
    },
  );

  it("end-to-end: unified sequence across all 3 sources broadcasts over WS and replays correctly", async () => {
    const { storePath, transcriptPath } = await writeCompactFixture(tmpDir);
    testRuntimeConfig.current = { session: { store: storePath } };
    const runtimeState = await createGatewayRuntimeState({
      cfg: {},
      bindHost: "127.0.0.1",
      port: 0,
      controlUiEnabled: false,
      controlUiBasePath: "/",
      openAiChatCompletionsEnabled: false,
      openResponsesEnabled: false,
      resolvedAuth: {} as never,
      getResolvedAuth: () => ({}) as never,
      isTerminalEnabled: () => false,
      hooksConfig: () => null,
      getHookClientIpConfig: () => ({}) as never,
      pluginRegistry: createEmptyPluginRegistry(),
      deps: {} as never,
      log: { info: () => {}, warn: () => {} },
      logHooks: { info: () => {}, warn: () => {}, error: () => {}, debug: () => {} } as never,
      logPlugins: { info: () => {}, warn: () => {}, error: () => {}, debug: () => {} } as never,
    } as never);

    const sent: unknown[] = [];
    const sock = {
      bufferedAmount: 0,
      sent,
      send: vi.fn((raw: string) => sent.push(JSON.parse(raw))),
      close: vi.fn(),
    };
    runtimeState.clients.add({
      connId: "c-ui",
      socket: sock as never,
      connect: {
        role: "operator",
        scopes: ["operator.read"],
        client: { id: "c-ui", version: "test", platform: "test", mode: "test" },
        minProtocol: 1,
        maxProtocol: 1,
      },
    } as unknown as GatewayWsClient);

    try {
      const key = "agent:main:main";
      const context = {
        ...(buildCompactContext(storePath) as object),
        broadcast: runtimeState.broadcast,
        broadcastToConnIds: runtimeState.broadcastToConnIds,
        getSessionEventSubscriberConnIds: () => new Set(["c-ui"]),
      } as never;
      const compact = async (params: { maxLines?: number }) => {
        const respond = vi.fn();
        await sessionsHandlers["sessions.compact"]({
          req: {} as never,
          params: { key, ...params },
          respond,
          context,
          client: null,
          isWebchatConnect: () => false,
        });
        expect(respond).toHaveBeenCalledWith(
          true,
          expect.objectContaining({ ok: true, compacted: true }),
          undefined,
        );
      };
      await compact({ maxLines: 1 });
      compactEmbeddedAgentSession.mockResolvedValueOnce({
        ok: true,
        compacted: true,
        result: { sessionId: "sess-after-full", tokenCountBefore: 20 },
      });
      await fs.appendFile(
        transcriptPath,
        JSON.stringify({ type: "message", role: "user", text: "full" }) + "\n",
      );
      await compact({});
      expect(compactEmbeddedAgentSession).toHaveBeenCalledOnce();

      await emitGatewaySessionEndPluginHook({
        cfg: {},
        sessionKey: "agent:main:main",
        sessionId: "sess-compact-1",
        storePath: "/tmp/s.json",
        reason: "daily",
        nextSessionId: "sess-day-2",
      } as never);
      const resetIds = ["sess-after-full"];
      for (const reason of ["new", "reset"] as const) {
        const respond = vi.fn();
        await sessionsHandlers["sessions.reset"]({
          req: { type: "req", id: reason, method: "sessions.reset" },
          params: { key, reason },
          respond,
          context,
          client: null,
          isWebchatConnect: () => false,
        });
        const stored = JSON.parse(await fs.readFile(storePath, "utf8"));
        resetIds.push(stored[key].sessionId);
        expect(respond).toHaveBeenCalledWith(
          true,
          expect.objectContaining({ ok: true, key }),
          undefined,
        );
      }
      expect(new Set(resetIds).size).toBe(3);

      const replacedFrames = sent.filter(
        (f) =>
          typeof f === "object" &&
          f !== null &&
          (f as { payload?: { kind?: string } }).payload?.kind === "session_replaced",
      ) as Array<{ payload: { kind: string; payload: { reason: string }; sequence: number } }>;
      expect(replacedFrames).toHaveLength(5);
      expect(replacedFrames.map((f) => f.payload.payload.reason)).toEqual([
        "compaction",
        "compaction",
        "midnight_rollover",
        "new_session",
        "new_session",
      ]);
      expect(replacedFrames.map((f) => f.payload.sequence)).toEqual([1, 2, 3, 4, 5]);

      const fullReplay = invokeReplay(getDefaultThreadEventsSubsystem(), "agent:main:main");
      const fullReplaced = fullReplay.events.filter((e) => e.kind === "session_replaced");
      expect(fullReplaced.map((e) => e.sequence)).toEqual([1, 2, 3, 4, 5]);

      expect(
        fullReplaced.map(({ payload }) => [payload.previousSessionKey, payload.newSessionKey]),
      ).toEqual([
        ["sess-compact-1", "sess-compact-1"],
        ["sess-compact-1", "sess-after-full"],
        ["sess-compact-1", "sess-day-2"],
        [resetIds[0], resetIds[1]],
        [resetIds[1], resetIds[2]],
      ]);
      expect(sent).toContainEqual(expect.objectContaining({ event: "sessions.changed" }));
      expect(sent).toContainEqual(
        expect.objectContaining({
          event: "session.operation",
          payload: expect.objectContaining({ phase: "end", completed: true }),
        }),
      );

      const tailReplay = invokeReplay(getDefaultThreadEventsSubsystem(), "agent:main:main", 2);
      const tailReplaced = tailReplay.events.filter((e) => e.kind === "session_replaced");
      expect(tailReplaced.map((e) => e.sequence)).toEqual([3, 4, 5]);
    } finally {
      await new Promise<void>((resolve) => {
        runtimeState.httpServer.close(() => resolve());
      });
      runtimeState.wss.close();
    }
  });

  it("sessions.create(resetExisting) and bare agent /new & /reset record session_replaced strictly once", async () => {
    const { storePath } = await writeCompactFixture(tmpDir);
    testRuntimeConfig.current = { session: { store: storePath, dmScope: "main" } };

    const runtimeState = await createGatewayRuntimeState({
      cfg: { session: { store: storePath, dmScope: "main" } } as never,
      bindHost: "127.0.0.1",
      port: 0,
      controlUiEnabled: false,
      controlUiBasePath: "",
      controlUiRoot: undefined,
      openAiChatCompletionsEnabled: false,
      openAiChatCompletionsConfig: undefined,
      openResponsesEnabled: false,
      openResponsesConfig: undefined,
      strictTransportSecurityHeader: undefined,
      resolvedAuth: { mode: "none" } as never,
      rateLimiter: undefined,
      gatewayTls: { enabled: false },
      hooksConfig: null,
      pluginRegistry: createEmptyPluginRegistry(),
      deps: {} as never,
      canvasRuntime: {} as never,
      canvasHostEnabled: false,
      allowCanvasHostInTests: false,
      logCanvas: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } as never,
      log: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } as never,
      logHooks: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } as never,
      logPlugins: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } as never,
    });

    const sent: unknown[] = [];
    runtimeState.clients.add({
      connId: "c-ui",
      connect: { role: "operator", scopes: ["operator.read", "operator.admin"] },
      socket: {
        bufferedAmount: 0,
        send: (data: string) => sent.push(JSON.parse(data)),
        close: vi.fn(),
      },
    } as unknown as GatewayWsClient);

    try {
      const key = "agent:main:main";
      const context = {
        ...(buildCompactContext(storePath) as object),
        getRuntimeConfig: () => ({ session: { store: storePath, dmScope: "main" } }),
        broadcast: runtimeState.broadcast,
        broadcastToConnIds: runtimeState.broadcastToConnIds,
        getSessionEventSubscriberConnIds: () => new Set(["c-ui"]),
        dedupe: new Map(),
        logGateway: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
      } as never;

      const ids: string[] = ["sess-compact-1"];
      const createRespond = vi.fn();
      await sessionsHandlers["sessions.create"]({
        req: { type: "req", id: "create-reset", method: "sessions.create" },
        params: { parentSessionKey: key, emitCommandHooks: true },
        respond: createRespond,
        context,
        client: null,
        isWebchatConnect: () => false,
      });
      expect(createRespond).toHaveBeenCalledWith(
        true,
        expect.objectContaining({ ok: true, key }),
        undefined,
      );
      ids.push(JSON.parse(await fs.readFile(storePath, "utf8"))[key].sessionId);

      for (const [cmd, idem] of [
        ["/new", "k8-1-idem-new"],
        ["/reset", "k8-1-idem-reset"],
      ] as const) {
        const respond = vi.fn();
        await agentHandlers.agent({
          req: { type: "req", id: idem, method: "agent" },
          params: { message: cmd, sessionKey: key, idempotencyKey: idem },
          respond,
          context,
          client: { connect: { role: "operator", scopes: ["operator.admin"] } } as never,
          isWebchatConnect: () => false,
        });
        expect(respond).toHaveBeenCalledWith(
          true,
          expect.objectContaining({ runId: idem, status: "ok" }),
          undefined,
          expect.anything(),
        );
        ids.push(JSON.parse(await fs.readFile(storePath, "utf8"))[key].sessionId);
      }

      expect(new Set(ids).size).toBe(4);
      const replacedFrames = sent.filter(
        (f) =>
          typeof f === "object" &&
          f !== null &&
          (f as { payload?: { kind?: string } }).payload?.kind === "session_replaced",
      ) as Array<{ payload: { sequence: number; payload: { reason: string } } }>;
      expect(replacedFrames).toHaveLength(3);
      expect(replacedFrames.map((f) => f.payload.sequence)).toEqual([1, 2, 3]);
      expect(replacedFrames.map((f) => f.payload.payload.reason)).toEqual([
        "new_session",
        "new_session",
        "new_session",
      ]);

      const replay = invokeReplay(getDefaultThreadEventsSubsystem(), key);
      const replayed = replay.events.filter((e) => e.kind === "session_replaced");
      expect(replayed.map((e) => e.sequence)).toEqual([1, 2, 3]);
      expect(
        replayed.map(({ payload }) => [payload.previousSessionKey, payload.newSessionKey]),
      ).toEqual([
        [ids[0], ids[1]],
        [ids[1], ids[2]],
        [ids[2], ids[3]],
      ]);
    } finally {
      await new Promise<void>((resolve) => {
        runtimeState.httpServer.close(() => resolve());
      });
      runtimeState.wss.close();
    }
  });
});
