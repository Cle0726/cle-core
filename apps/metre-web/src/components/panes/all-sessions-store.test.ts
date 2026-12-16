import { describe, expect, it } from "vitest";
import { buildAllSessionsView } from "./all-sessions-store.ts";
import type { SessionRow } from "../../transport/rpc-types.ts";

function session(overrides: Partial<SessionRow> = {}): SessionRow {
  return { key: "s1", ...overrides };
}

describe("buildAllSessionsView", () => {
  it("returns an empty view for no sessions", () => {
    const view = buildAllSessionsView([]);
    expect(view).toEqual({ rows: [], runningCount: 0, waitingCount: 0, hiddenCount: 0 });
  });

  it("falls back to a default title when label is missing or empty", () => {
    const view = buildAllSessionsView([session({ key: "a", label: "" }), session({ key: "b" })]);
    expect(view.rows.map((r) => r.title)).toEqual(["新会话", "新会话"]);
  });

  it("keeps a real label", () => {
    const view = buildAllSessionsView([session({ key: "a", label: "Review PR" })]);
    expect(view.rows[0]!.title).toBe("Review PR");
  });

  it("marks a session with an active run as run, otherwise done; never wait", () => {
    const view = buildAllSessionsView([
      session({ key: "a", hasActiveRun: true }),
      session({ key: "b", hasActiveRun: false }),
      session({ key: "c" }),
    ]);
    expect(view.rows.map((r) => r.mark)).toEqual(["run", "done", "done"]);
    expect(view.waitingCount).toBe(0);
  });

  it("counts running sessions correctly", () => {
    const view = buildAllSessionsView([
      session({ key: "a", hasActiveRun: true }),
      session({ key: "b", hasActiveRun: true }),
      session({ key: "c", hasActiveRun: false }),
    ]);
    expect(view.runningCount).toBe(2);
  });

  it("groups children under their parent via parentSessionKey, with increasing depth", () => {
    const view = buildAllSessionsView([
      session({ key: "parent", updatedAt: 1 }),
      session({ key: "child", parentSessionKey: "parent", updatedAt: 2 }),
    ]);
    expect(view.rows.map((r) => ({ key: r.key, depth: r.depth }))).toEqual([
      { key: "parent", depth: 0 },
      { key: "child", depth: 1 },
    ]);
    expect(view.rows[0]!.childCount).toBe(1);
    expect(view.rows[1]!.childCount).toBe(0);
  });

  it("applies the running filter, keeping ancestors of a matching descendant", () => {
    const view = buildAllSessionsView(
      [
        session({ key: "parent", hasActiveRun: false }),
        session({ key: "child", parentSessionKey: "parent", hasActiveRun: true }),
        session({ key: "other", hasActiveRun: false }),
      ],
      "running",
    );
    expect(view.rows.map((r) => r.key)).toEqual(["parent", "child"]);
  });

  it("caps visible rows at 12 and reports the rest in hiddenCount, without a reveal affordance", () => {
    const sessions = Array.from({ length: 15 }, (_, i) => session({ key: `s${i}`, updatedAt: i }));
    const view = buildAllSessionsView(sessions);
    expect(view.rows).toHaveLength(12);
    expect(view.hiddenCount).toBe(3);
  });

  it("hiddenCount is 0 when nothing is cut off", () => {
    const view = buildAllSessionsView([session({ key: "a" })]);
    expect(view.hiddenCount).toBe(0);
  });

  it("ignores malformed rows that are not valid SessionRow objects", () => {
    const view = buildAllSessionsView([session({ key: "a" }), { nope: true } as unknown as SessionRow, null as unknown as SessionRow]);
    expect(view.rows.map((r) => r.key)).toEqual(["a"]);
  });
});

it("uses run IDs for the running filter, mark and session count", () => {
  const rows = [
    session({ key: "a", activeRunIds: ["r1", "r2"], label: "等待" }),
    session({ key: "b", activeRunIds: [] }),
  ];
  const view = buildAllSessionsView(rows, "running");
  expect(view.runningCount).toBe(1);
  expect(view.rows.map((item) => item.mark)).toEqual(["run"]);
  expect(buildAllSessionsView(rows, "waiting").rows).toEqual([]);
  expect(rows[0]?.hasActiveRun).toBeUndefined();
});
