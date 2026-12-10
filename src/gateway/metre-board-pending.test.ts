// K8-4 late-approval evidence, gateway side: a pending approval registered on
// the pending-request store reaches the board snapshot as a pending item and a
// waiting voice. The live metre-web side of the same flow is
// apps/metre-web/src/testing/k8-acceptance-evidence.test.ts.
//
// The `it.fails` case is a known defect written with the correct expectation:
// drop `.fails` in the PR that fixes it.
import { describe, expect, it } from "vitest";
import { projectMetreBoardFromEvents } from "./metre-board-projection.js";
import { createPendingRequestStore } from "./pending-requests.js";
import { createThreadEventStore } from "./thread-events.js";

describe("metre board pending approvals", () => {
  it("projects a registered approval as a pending item and a waiting voice", () => {
    const events = createThreadEventStore({});
    const pending = createPendingRequestStore({ threadEventStore: events, now: () => 10 });
    pending.registerPending({
      id: "approval-1",
      threadId: "t1",
      source: "exec_approval",
      payload: { summary: "允许操作" },
    });
    const snapshot = projectMetreBoardFromEvents({
      events: events.replayAfter("t1").events,
      pendingRecords: pending.listPending("t1"),
      threads: [{ threadId: "t1", title: "待审任务" }],
      now: 11,
    });
    expect(snapshot.pending.map((item) => item.id)).toEqual(["approval-1"]);
    expect(snapshot.pending[0]?.source).toBe("approval");
    expect(snapshot.voices[0]?.mark).toBe("wait");
  });

  // Known defect: a pending record retained without its thread event projects
  // the voice as done instead of waiting on the user.
  it.fails("marks a voice with a retained pending record as waiting", () => {
    const snapshot = projectMetreBoardFromEvents({
      events: [],
      threads: [{ threadId: "t1", title: "待审任务" }],
      pendingRecords: [{ id: "p1", threadId: "t1", source: "exec_approval", state: "pending" }],
      now: 11,
    });
    expect(snapshot.pending).toHaveLength(1);
    expect(snapshot.voices[0]?.mark).toBe("wait");
  });
});
