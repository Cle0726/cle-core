/* @vitest-environment jsdom */
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ThreadEventEnvelope, ThreadEventsReplayResult } from "../transport/rpc-types.js";
import { MetreApp } from "./metre-app.js";

const THREAD = "agent:metre:gap-fixture";
const OTHER = "agent:metre:separate-fixture";

function envelope(sequence: number, threadId = THREAD): ThreadEventEnvelope {
  return {
    sequence,
    threadId,
    kind: "assistant_message",
    at: sequence * 1000,
    payload: {
      role: "assistant",
      text: (threadId === THREAD ? "FIXTURE_A_" : "FIXTURE_B_") + sequence,
    },
  };
}

function replay(cursor: number, last: number, threadId = THREAD): ThreadEventsReplayResult {
  return {
    threadId,
    mode: cursor === 0 ? "snapshot" : "delta",
    events: Array.from({ length: last - cursor }, (_, i) => envelope(cursor + i + 1, threadId)),
    lastSequence: last,
    synchronized: true,
  };
}

async function mountReconnected() {
  const cursors: number[] = [];
  const refused: string[] = [];
  let phase: "normal" | "hold" | "follow" | "fail" = "normal";
  let serverLast = 1;
  let finish: ((ok: boolean | number) => void) | undefined;
  const app = document.createElement("metre-app") as MetreApp;
  app.model = {
    connection: "connected",
    selectedKey: THREAD,
    sessions: [
      { key: THREAD, label: "回放夹具" },
      { key: OTHER, label: "另一会话" },
    ],
    rpc: {
      request: async (method, params) => {
        if (method === "chat.history" && [THREAD, OTHER].includes(String(params.sessionKey))) {
          return { sessionKey: params.sessionKey, messages: [] };
        }
        if (method === "sessions.usage") {
          return { sessions: [], totals: { input: 0, output: 0 } };
        }
        if (
          method !== "thread.events.replay" ||
          ![THREAD, OTHER].includes(String(params.threadId))
        ) {
          refused.push(method);
          throw new Error("unexpected fixture request " + method);
        }
        const cursor = typeof params.afterSequence === "number" ? params.afterSequence : 0;
        if (params.threadId === OTHER) {
          return replay(cursor, 1, OTHER);
        }
        cursors.push(cursor);
        if (phase === "hold") {
          phase = "follow";
          return new Promise<ThreadEventsReplayResult>((resolve, reject) => {
            finish = (value) => {
              finish = undefined;
              if (value === false) {
                phase = "fail";
                reject(new Error("fixture read was interrupted"));
              } else if (typeof value === "number") {
                resolve(replay(cursor, value));
              } else {
                resolve(replay(cursor, serverLast));
              }
            };
          });
        }
        if (phase === "fail") {
          throw new Error("fixture trailing read was interrupted");
        }
        return replay(cursor, serverLast);
      },
    },
  };
  document.body.append(app);
  const timeline = () =>
    app.shadowRoot!.querySelector("metre-timeline") as HTMLElement & {
      readonly items: readonly { readonly sequence: number }[];
      readonly updateComplete: Promise<unknown>;
    };
  const rows = () =>
    [...(timeline()?.shadowRoot?.querySelectorAll("metre-turn-item") ?? [])].flatMap(
      (row) => row.shadowRoot?.textContent?.match(/FIXTURE_[AB]_\d+/g) ?? [],
    );
  const settle = async () => {
    await new Promise((resolve) => {
      setTimeout(resolve, 0);
    });
    await app.updateComplete;
    await timeline()?.updateComplete;
  };
  const banner = () =>
    app.shadowRoot?.querySelector("metre-offline-banner")?.shadowRoot?.querySelector(".banner");
  await vi.waitFor(() => expect(rows()).toEqual(["FIXTURE_A_1"]));
  app.model = { ...app.model, connection: "reconnecting" };
  await settle();
  expect(banner()?.getAttribute("data-status")).toBe("reconnecting");
  app.model = { ...app.model, connection: "connected" };
  await settle();
  // The production bootstrap also explicitly catches up the selected thread.
  await app.syncThread(THREAD);
  await settle();
  expect(banner()).toBeNull();
  expect(cursors).toEqual([0, 1, 1]);
  return {
    app,
    rows,
    cursors,
    refused,
    settle,
    startGap: async () => {
      phase = "hold";
      serverLast = 3;
      app.onThreadEvent(envelope(3));
      await vi.waitFor(() => expect(finish).toBeTypeOf("function"));
      expect(rows()).toEqual(["FIXTURE_A_1"]);
      expect(cursors).toEqual([0, 1, 1, 1]);
    },
    finishGap: (result: number | boolean = true) => finish!(result),
    allowRecovery: () => {
      phase = "normal";
    },
  };
}

describe("Metre mounted replay publication", () => {
  afterEach(() => document.body.replaceChildren());

  it.each([3, 1])(
    "paints recovered rows without a later live event (first read reaches %s)",
    async (firstLast) => {
      const f = await mountReconnected();
      await f.startGap();
      f.finishGap(firstLast);
      await vi.waitFor(() =>
        expect(f.rows()).toEqual(["FIXTURE_A_1", "FIXTURE_A_2", "FIXTURE_A_3"]),
      );
      expect(f.cursors).toEqual([0, 1, 1, 1, firstLast]);
      expect(f.refused).toEqual([]);
    },
  );

  it.each(["switch", "disconnect", "detach"] as const)(
    "does not paint an old replay after %s",
    async (change) => {
      const f = await mountReconnected();
      await f.startGap();
      if (change === "switch") {
        f.app.model = { ...f.app.model, selectedKey: OTHER };
        await vi.waitFor(() => expect(f.rows()).toEqual(["FIXTURE_B_1"]));
      } else if (change === "disconnect") {
        f.app.model = { ...f.app.model, connection: "reconnecting" };
      } else {
        f.app.remove();
      }
      await f.settle();
      f.finishGap();
      await vi.waitFor(() => expect(f.cursors).toEqual([0, 1, 1, 1, 3]));
      await f.settle();
      if (change === "detach") {
        document.body.append(f.app);
        await f.settle();
      }
      expect(f.rows()).toEqual([change === "switch" ? "FIXTURE_B_1" : "FIXTURE_A_1"]);
      expect(f.refused).toEqual([]);
    },
  );

  it("keeps the previous projection after failed reads and recovers on the next connection", async () => {
    const f = await mountReconnected();
    await f.startGap();
    f.finishGap(false);
    await vi.waitFor(() => expect(f.cursors).toEqual([0, 1, 1, 1, 1]));
    await f.settle();
    expect(f.rows()).toEqual(["FIXTURE_A_1"]);

    f.allowRecovery();
    f.app.model = { ...f.app.model, connection: "reconnecting" };
    await f.settle();
    f.app.model = { ...f.app.model, connection: "connected" };
    await vi.waitFor(() => expect(f.rows()).toEqual(["FIXTURE_A_1", "FIXTURE_A_2", "FIXTURE_A_3"]));
    expect(f.refused).toEqual([]);
  });
});
