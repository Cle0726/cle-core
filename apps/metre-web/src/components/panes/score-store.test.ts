import { describe, expect, it } from "vitest";
import {
  buildChanges,
  buildErrors,
  buildPending,
  buildPlan,
  buildScoreView,
  buildVoices,
  markOfVoice,
} from "./score-store.ts";
import type { PendingRequestRecord, SessionRow, ThreadEventEnvelope } from "../../transport/rpc-types.ts";

function session(overrides: Partial<SessionRow> = {}): SessionRow {
  return { key: "s1", ...overrides };
}

function event(overrides: Partial<ThreadEventEnvelope> = {}): ThreadEventEnvelope {
  return { sequence: 1, threadId: "s1", kind: "noop", ...overrides };
}

function pendingRecord(overrides: Partial<PendingRequestRecord> = {}): PendingRequestRecord {
  return {
    id: "p1",
    threadId: "s1",
    source: "user_question",
    state: "pending",
    createdAt: 0,
    ...overrides,
  };
}

describe("markOfVoice", () => {
  it("wait wins over everything else", () => {
    expect(markOfVoice(session({ hasActiveRun: true }), true, true)).toBe("wait");
  });

  it("fail wins over run when not pending", () => {
    expect(markOfVoice(session({ hasActiveRun: true }), true, false)).toBe("fail");
  });

  it("run when active and no error/pending", () => {
    expect(markOfVoice(session({ hasActiveRun: true }), false, false)).toBe("run");
  });

  it("done when inactive and no error/pending", () => {
    expect(markOfVoice(session({ hasActiveRun: false }), false, false)).toBe("done");
  });

  it("done when hasActiveRun is undefined", () => {
    expect(markOfVoice(session({}), false, false)).toBe("done");
  });
});

describe("buildVoices", () => {
  it("falls back to a default title when label is missing or empty", () => {
    const rows = buildVoices([session({ key: "a", label: "" }), session({ key: "b" })], [], []);
    expect(rows.map((r) => r.title)).toEqual(["新会话", "新会话"]);
  });

  it("keeps a real label", () => {
    const rows = buildVoices([session({ key: "a", label: "Fix the thing" })], [], []);
    expect(rows[0]!.title).toBe("Fix the thing");
  });

  it("prefers model over modelProvider, falls back to null", () => {
    const rows = buildVoices(
      [
        session({ key: "a", model: "opus", modelProvider: "anthropic" }),
        session({ key: "b", modelProvider: "anthropic" }),
        session({ key: "c" }),
      ],
      [],
      [],
    );
    expect(rows.map((r) => r.model)).toEqual(["opus", "anthropic", null]);
  });

  it("marks a voice with a pending question as wait even if it has an active run", () => {
    const rows = buildVoices(
      [session({ key: "a", hasActiveRun: true })],
      [{ id: "p1", sessionKey: "a", summary: "x", createdAt: 0 }],
      [],
    );
    expect(rows[0]!.mark).toBe("wait");
  });

  it("marks a voice with an error as fail", () => {
    const rows = buildVoices([session({ key: "a", hasActiveRun: true })], [], [{ sessionKey: "a", reason: "boom", at: 0 }]);
    expect(rows[0]!.mark).toBe("fail");
  });
});

describe("buildPlan", () => {
  it("returns empty when there is no plan.updated event", () => {
    expect(buildPlan([event({ kind: "agent_item" })])).toEqual([]);
  });

  it("uses only the latest plan.updated envelope by sequence", () => {
    const events = [
      event({ kind: "plan.updated", sequence: 1, payload: { steps: [{ text: "old" }] } }),
      event({ kind: "plan.updated", sequence: 2, payload: { steps: [{ text: "new" }] } }),
    ];
    const plan = buildPlan(events);
    expect(plan).toHaveLength(1);
    expect(plan[0]!.text).toBe("new");
  });

  it("maps known status synonyms and defaults unknown ones to pending", () => {
    const events = [
      event({
        kind: "plan.updated",
        sequence: 1,
        payload: {
          steps: [
            { text: "a", status: "complete" },
            { text: "b", status: "in_progress" },
            { text: "c", status: "blocked" },
            { text: "d", status: "mystery" },
            { text: "e" },
          ],
        },
      }),
    ];
    const plan = buildPlan(events);
    expect(plan.map((s) => s.state)).toEqual(["done", "active", "stuck", "pending", "pending"]);
  });

  it("skips steps with no text/title and synthesizes an id when missing", () => {
    const events = [
      event({
        kind: "plan.updated",
        sequence: 5,
        id: "env-5",
        payload: { steps: [{ status: "done" }, { title: "has title" }] },
      }),
    ];
    const plan = buildPlan(events);
    expect(plan).toHaveLength(1);
    expect(plan[0]!.text).toBe("has title");
    expect(plan[0]!.id).toBe("env-5:1");
  });

  it("tolerates a non-array/missing steps field", () => {
    expect(buildPlan([event({ kind: "plan.updated", sequence: 1, payload: {} })])).toEqual([]);
    expect(buildPlan([event({ kind: "plan.updated", sequence: 1, payload: { steps: "nope" } })])).toEqual([]);
  });
});

describe("buildPending", () => {
  it("only includes user_question records in the pending state", () => {
    const records = [
      pendingRecord({ id: "a", source: "user_question", state: "pending" }),
      pendingRecord({ id: "b", source: "exec_approval", state: "pending" }),
      pendingRecord({ id: "c", source: "user_question", state: "resolved" }),
    ];
    expect(buildPending(records).map((r) => r.id)).toEqual(["a"]);
  });

  it("reads summary, falling back to command, then a default", () => {
    const records = [
      pendingRecord({ id: "a", payload: { summary: "please confirm" } }),
      pendingRecord({ id: "b", payload: { command: "rm -rf" } }),
      pendingRecord({ id: "c", payload: {} }),
    ];
    expect(buildPending(records).map((r) => r.summary)).toEqual(["please confirm", "rm -rf", "等你确认"]);
  });

  it("reads sessionKey from payload and preserves createdAt", () => {
    const records = [pendingRecord({ id: "a", payload: { sessionKey: "child-1" }, createdAt: 42 })];
    const pending = buildPending(records);
    expect(pending[0]!.sessionKey).toBe("child-1");
    expect(pending[0]!.createdAt).toBe(42);
  });

  it("sessionKey is null when payload lacks it", () => {
    expect(buildPending([pendingRecord({ payload: {} })])[0]!.sessionKey).toBeNull();
  });
});

describe("buildChanges", () => {
  it("only includes agent_patch events", () => {
    const events = [event({ kind: "agent_item" }), event({ kind: "agent_patch", payload: { path: "a.ts" } })];
    expect(buildChanges(events)).toHaveLength(1);
  });

  it("skips agent_patch events with no path/file", () => {
    expect(buildChanges([event({ kind: "agent_patch", payload: {} })])).toEqual([]);
  });

  it("reads path, falling back to file; added/removed fall back to insertions/deletions then 0", () => {
    const events = [
      event({ kind: "agent_patch", threadId: "s1", payload: { file: "b.ts", insertions: 3, deletions: 1 } }),
      event({ kind: "agent_patch", threadId: "s2", payload: { path: "c.ts", added: 5, removed: 2 } }),
      event({ kind: "agent_patch", threadId: "s3", payload: { path: "d.ts" } }),
    ];
    const changes = buildChanges(events);
    expect(changes).toEqual([
      { sessionKey: "s1", path: "b.ts", added: 3, removed: 1 },
      { sessionKey: "s2", path: "c.ts", added: 5, removed: 2 },
      { sessionKey: "s3", path: "d.ts", added: 0, removed: 0 },
    ]);
  });
});

describe("buildErrors", () => {
  it("only includes agent_error events", () => {
    expect(buildErrors([event({ kind: "agent_lifecycle" })])).toEqual([]);
  });

  it("reads reason, falling back to message, then a default label", () => {
    const events = [
      event({ kind: "agent_error", threadId: "s1", payload: { reason: "timeout" } }),
      event({ kind: "agent_error", threadId: "s2", payload: { message: "boom" } }),
      event({ kind: "agent_error", threadId: "s3", payload: {} }),
    ];
    expect(buildErrors(events).map((e) => e.reason)).toEqual(["timeout", "boom", "出错"]);
  });

  it("defaults a missing `at` to 0", () => {
    const events = [event({ kind: "agent_error", threadId: "s1", payload: {}, at: undefined })];
    expect(buildErrors(events)[0]!.at).toBe(0);
  });
});

describe("buildScoreView", () => {
  it("assembles all five sections from independent inputs", () => {
    const sessions = [session({ key: "s1", hasActiveRun: true })];
    const events = [
      event({ kind: "plan.updated", sequence: 1, payload: { steps: [{ text: "step" }] } }),
      event({ kind: "agent_patch", threadId: "s1", payload: { path: "a.ts" } }),
      event({ kind: "agent_error", threadId: "s1", payload: { reason: "oops" } }),
    ];
    const pendingRecords = [pendingRecord({ payload: { sessionKey: "s1" } })];

    const view = buildScoreView(sessions, events, pendingRecords);

    expect(view.voices).toHaveLength(1);
    expect(view.voices[0]!.mark).toBe("wait");
    expect(view.plan).toHaveLength(1);
    expect(view.pending).toHaveLength(1);
    expect(view.changes).toHaveLength(1);
    expect(view.errors).toHaveLength(1);
  });

  it("degrades every section to empty when all inputs are empty", () => {
    const view = buildScoreView([], [], []);
    expect(view).toEqual({ voices: [], plan: [], pending: [], changes: [], errors: [] });
  });
});

it("recognizes run IDs without overriding waiting or failed voices", () => {
  const active = session({ activeRunIds: ["r1"] });
  expect(markOfVoice(active, false, false)).toBe("run");
  expect(markOfVoice(active, false, true)).toBe("wait");
  expect(markOfVoice(active, true, false)).toBe("fail");
  expect(markOfVoice(session({ activeRunIds: [] }), false, false)).toBe("done");
});

it("keeps one latest error per voice across replay and out-of-order delivery", () => {
  const latest = event({ kind: "agent_error", sequence: 8, at: 30, payload: { reason: "latest" } });
  const older = event({ kind: "agent_error", sequence: 3, payload: { reason: "old" } });
  const other = event({ kind: "agent_error", threadId: "s2", payload: { message: "other" } });
  expect(buildErrors([older, other, latest, latest, older])).toEqual([
    { sessionKey: "s1", reason: "latest", at: 30 },
    { sessionKey: "s2", reason: "other", at: 0 },
  ]);
});
