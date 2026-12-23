// K8-5: the event table and role checks below the transport must agree with the
// permissions that a real WebSocket handshake and replay RPC enforce.
import { randomUUID } from "node:crypto";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { PROTOCOL_VERSION } from "../../packages/gateway-protocol/src/index.js";
import { withTempDir } from "../test-utils/temp-dir.js";
import { createGatewayBroadcaster } from "./server-broadcast.js";
import type { GatewayWsClient } from "./server/ws-types.js";
import {
  connectReq,
  createGatewaySuiteHarness,
  installGatewayTestHooks,
  rpcReq,
} from "./test-helpers.js";
import { getDefaultThreadEventsSubsystem } from "./thread-events-subsystem.js";

const chatEvents = [
  "agent",
  "chat",
  "thread.event",
  "sessions.changed",
  "session.message",
  "session.operation",
  "session.tool",
];
const approval = "exec.approval.requested";
const pairing = "device.pair.requested";
const terminal = "terminal.data";
const protectedEvents = [...chatEvents, approval, pairing, terminal];

// An independent policy oracle: do not derive these expectations from the implementation.
const recipients = [
  { name: "pair", role: "operator", scopes: ["operator.pairing"], allowed: [pairing] },
  { name: "node", role: "node", scopes: ["operator.read", "operator.admin"], allowed: [] },
  { name: "read", role: "operator", scopes: ["operator.read"], allowed: chatEvents },
  { name: "approvals", role: "operator", scopes: ["operator.approvals"], allowed: [approval] },
  { name: "admin", role: "operator", scopes: ["operator.admin"], allowed: protectedEvents },
];

function recorder(connId: string, role: string, scopes: string[]) {
  const received: string[] = [];
  const client: GatewayWsClient = {
    connId,
    usesSharedGatewayAuth: false,
    connect: {
      minProtocol: PROTOCOL_VERSION,
      maxProtocol: PROTOCOL_VERSION,
      client: { id: "test", mode: "test", platform: "test", version: "1" },
      role,
      scopes,
    },
    socket: {
      bufferedAmount: 0,
      send: (data: string) => received.push((JSON.parse(data) as { event: string }).event),
    } as unknown as GatewayWsClient["socket"],
  };
  return { client, received };
}

describe.each(["broadcast", "targeted"] as const)("K8-5 %s", (mode) => {
  it.each(recipients)(
    "$name receives precisely its permitted events",
    ({ name, role, scopes, allowed }) => {
      const target = recorder(name, role, scopes);
      const untargeted = recorder("control", "operator", ["operator.admin"]);
      const gateway = createGatewayBroadcaster({
        clients: new Set([target.client, untargeted.client]),
      });
      const events = [...protectedEvents, "tick"];
      for (const event of events) {
        if (mode === "targeted") {
          gateway.broadcastToConnIds(event, {}, new Set([name]));
        } else {
          gateway.broadcast(event, {});
        }
      }
      // Even the node receives the public tick: silence cannot masquerade as an access denial.
      expect(target.received).toEqual([...allowed, "tick"]);
      expect(untargeted.received).toEqual(mode === "targeted" ? [] : events);
    },
  );
});

describe("K8-5 WS scope guard", () => {
  installGatewayTestHooks();
  it("binds live thread events and replay to the read grant, not the pairing grant", async () => {
    await withTempDir("k8-ws-scope-", async (dir) => {
      const token = randomUUID();
      const harness = await createGatewaySuiteHarness({
        serverOptions: { auth: { mode: "token", token } },
      });
      type Socket = Awaited<ReturnType<typeof harness.openWs>>;
      const sockets: Socket[] = [];
      try {
        const threadId = `k8-scope-${randomUUID()}`;
        const connect = async (scope: string) => {
          const ws = await harness.openWs();
          sockets.push(ws);
          const hello = await connectReq(ws, {
            role: "operator",
            scopes: [scope],
            token,
            skipDefaultAuth: true,
            prePairDevice: true,
            deviceIdentityPath: path.join(dir, `${scope}.json`),
          });
          expect(hello.ok).toBe(true);
          const auth = hello.payload?.auth as { role?: string; scopes?: string[] } | undefined;
          expect(auth?.role).toBe("operator");
          expect(auth?.scopes).toEqual([scope]);
          const live: unknown[] = [];
          ws.on("message", (data) => {
            const frame = JSON.parse(data.toString()) as {
              type: string;
              event?: string;
              payload?: { threadId?: string };
            };
            if (
              frame.type === "event" &&
              frame.event === "thread.event" &&
              frame.payload?.threadId === threadId
            ) {
              live.push(frame.payload);
            }
          });
          return { ws, live };
        };
        const read = await connect("operator.read");
        const pair = await connect("operator.pairing");
        const envelope = getDefaultThreadEventsSubsystem().events.append(threadId, "fixture", {
          n: 1,
        });

        // append synchronously enqueues any permitted live frames; the response on
        // each same ordered socket is a barrier, not a sleep or a negative timeout.
        const readReplay = await rpcReq(read.ws, "thread.events.replay", { threadId });
        const pairReplay = await rpcReq(pair.ws, "thread.events.replay", { threadId });
        expect(readReplay.ok).toBe(true);
        expect(readReplay.payload?.events).toEqual([envelope]);
        expect(read.live).toEqual([envelope]);
        expect(pairReplay.ok).toBe(false);
        expect(pairReplay.error?.message).toBe("missing scope: operator.read");
        expect(pairReplay.payload).toBeUndefined();
        expect(pair.live).toEqual([]);
      } finally {
        for (const ws of sockets) {
          ws.close();
        }
        await harness.close();
      }
    });
  }, 120_000);
});
