// Control UI tests cover pure workboard state, health and preset helpers.
import { describe, expect, it } from "vitest";
import {
  filterWorkboardCardsForPreset,
  getWorkboardState,
  summarizeWorkboardHealth,
  workboardCardMatchesHealthKey,
  workboardHasActiveWrites,
  workboardMutationsReady,
  type WorkboardCard,
} from "./index.ts";

function card(over: Partial<WorkboardCard> = {}): WorkboardCard {
  return {
    id: "c1",
    title: "t",
    status: "todo",
    priority: "normal",
    labels: [],
    position: 0,
    createdAt: 1,
    updatedAt: 1,
    ...over,
  } as WorkboardCard;
}

const none = new Map();

describe("getWorkboardState", () => {
  it("returns a stable per-host state", () => {
    const host = {};
    expect(getWorkboardState(host)).toBe(getWorkboardState(host));
    expect(getWorkboardState({})).not.toBe(getWorkboardState(host));
  });

  it("starts mutation-ready with no active writes", () => {
    const state = getWorkboardState({});
    expect(workboardMutationsReady(state)).toBe(true);
    expect(workboardHasActiveWrites(state)).toBe(false);
  });

  it("reports active writes and non-ready mutation states", () => {
    const state = getWorkboardState({});
    state.busyCardIds.add("c1");
    expect(workboardHasActiveWrites(state)).toBe(true);
    state.busyCardIds.clear();
    state.mutationReadiness = "canonical_reload_required";
    expect(workboardMutationsReady(state)).toBe(false);
  });
});

describe("workboardCardMatchesHealthKey", () => {
  it("matches status-based keys", () => {
    expect(workboardCardMatchesHealthKey(card({ status: "running" }), "running", [])).toBe(true);
    expect(workboardCardMatchesHealthKey(card({ status: "blocked" }), "blocked", [])).toBe(true);
    expect(workboardCardMatchesHealthKey(card({ status: "todo" }), "blocked", [])).toBe(false);
  });

  it("flags ready cards without an agent or claim", () => {
    expect(workboardCardMatchesHealthKey(card({ status: "ready" }), "readyUnassigned", [])).toBe(
      true,
    );
    expect(
      workboardCardMatchesHealthKey(card({ status: "ready", agentId: "a" }), "readyUnassigned", []),
    ).toBe(false);
  });

  it("flags done cards lacking proof evidence", () => {
    expect(workboardCardMatchesHealthKey(card({ status: "done" }), "missingProof", [])).toBe(true);
  });
});

describe("summarizeWorkboardHealth", () => {
  it("counts cards per health bucket", () => {
    const summary = summarizeWorkboardHealth({
      cards: [
        card({ id: "a", status: "running" }),
        card({ id: "b", status: "blocked" }),
        card({ id: "c", status: "ready" }),
        card({ id: "d", status: "done" }),
      ],
      tasksByCardId: none,
      sessions: [],
    });
    expect(summary.running).toBe(1);
    expect(summary.blocked).toBe(1);
    expect(summary.readyUnassigned).toBe(1);
    expect(summary.missingProof).toBe(1);
    expect(summary.failedAttempts).toBe(0);
  });

  it("uses metadata.failureCount when present", () => {
    const summary = summarizeWorkboardHealth({
      cards: [card({ metadata: { failureCount: 3 } as WorkboardCard["metadata"] })],
      tasksByCardId: none,
      sessions: [],
    });
    expect(summary.failedAttempts).toBe(3);
  });
});

describe("filterWorkboardCardsForPreset", () => {
  const cards = [
    card({ id: "a", status: "ready" }),
    card({ id: "b", status: "review", agentId: "x" }),
    card({ id: "c", status: "done", completedAt: Date.now() }),
    card({ id: "d", status: "done", completedAt: 1 }),
  ];
  const run = (preset: Parameters<typeof filterWorkboardCardsForPreset>[0]["preset"]) =>
    filterWorkboardCardsForPreset({ cards, preset, tasksByCardId: none, sessions: [] }).map(
      (c) => c.id,
    );

  it("filters by simple status presets", () => {
    expect(run("all")).toEqual(["a", "b", "c", "d"]);
    expect(run("ready")).toEqual(["a"]);
    expect(run("review")).toEqual(["b"]);
  });

  it("separates recently done from old done and flags missing proof", () => {
    expect(run("recently_done")).toEqual(["c"]);
    expect(run("missing_proof")).toEqual(["c", "d"]);
  });

  it("default_agent keeps unassigned cards, or the named agent's", () => {
    expect(run("default_agent")).toEqual(["a", "c", "d"]);
    const out = filterWorkboardCardsForPreset({
      cards,
      preset: "default_agent",
      tasksByCardId: none,
      sessions: [],
      defaultAgentId: "x",
    }).map((c) => c.id);
    expect(out).toEqual(["a", "b", "c", "d"]);
  });
});
