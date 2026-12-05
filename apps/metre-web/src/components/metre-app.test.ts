// K8-3 PR-2b integration tests for the metre-app <-> thread-store wiring.
//
// Covers the two consistency properties required by
// briefs/cle-core-1120/K8-3-FRONTEND-DESIGN.md §4 L289 for PR-2b:
//  1. 30s disconnect/reconnect: a client that misses live envelopes while
//     disconnected still ends up with the exact same turn-item projection
//     once reconnected, as a client that was connected the whole time.
//  2. Dual-client same-session consistency: two independent bridges against
//     the same gateway state converge to an identical projection.
//
// MetreThreadBridge is deliberately framework-free (see components/metre-app.ts),
// so these tests exercise it directly without mounting any Lit component or
// touching the DOM.

import { describe, expect, it } from "vitest";
import { MetreThreadBridge } from "./metre-app.js";
import type { ThreadEventEnvelope, ThreadEventsReplayResult } from "../transport/rpc-types.js";
import type { ThreadRpc } from "../transport/thread-stream-client.js";

const THREAD_ID = "t1";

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
