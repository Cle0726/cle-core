import { describe, expect, test } from "vitest";
import { ThreadEventsClient } from "../../ui/src/lib/thread-events/thread-events-client.js";
import {
  connectOk,
  installGatewayTestHooks,
  rpcReq,
  startServerWithClient,
} from "./test-helpers.js";
import {
  getDefaultThreadEventsSubsystem,
  resetDefaultThreadEventsSubsystemForTests,
} from "./thread-events-subsystem.js";

installGatewayTestHooks();

describe("thread replay across gateway server restart", () => {
  test("reconnects over WebSocket when a new event store reuses the old sequence", async () => {
    let started: Awaited<ReturnType<typeof startServerWithClient>> | null = null;
    const close = async () => {
      if (!started) {
        return;
      }
      started.ws.close();
      await started.server.close();
      started.envSnapshot.restore();
      started = null;
    };
    try {
      resetDefaultThreadEventsSubsystemForTests();
      started = await startServerWithClient("restart-test-token");
      await connectOk(started.ws);
      const client = new ThreadEventsClient({
        bus: { emit() {} },
        rpc: {
          async request(method, params) {
            if (!started) {
              throw new Error("test gateway unavailable");
            }
            const result = await rpcReq(started.ws, method, params);
            if (!result.ok) {
              throw new Error(result.error?.message ?? "RPC failed");
            }
            return result.payload;
          },
        },
      });
      getDefaultThreadEventsSubsystem().events.append("agent:main:restart-test", "before");
      expect(
        (await client.sync("agent:main:restart-test"))?.events.map((event) => event.kind),
      ).toEqual(["before"]);

      await close();
      // A real process restart would discard this singleton. Reset it explicitly because
      // the two isolated test servers run in the same Vitest process.
      resetDefaultThreadEventsSubsystemForTests();
      started = await startServerWithClient("restart-test-token");
      await connectOk(started.ws);
      getDefaultThreadEventsSubsystem().events.append("agent:main:restart-test", "after");
      expect(
        (await client.sync("agent:main:restart-test"))?.events.map((event) => event.kind),
      ).toEqual(["after"]);
      client.dispose();
    } finally {
      await close();
      resetDefaultThreadEventsSubsystemForTests();
    }
  }, 60_000);
});
