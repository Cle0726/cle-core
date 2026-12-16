import { describe, expect, it } from "vitest";
import { FROZEN_TIME_MS } from "./frozen-clock.js";
import {
  SCENARIO_IDS,
  VIEWPORT_COMPACT,
  VIEWPORT_NARROW,
  VIEWPORT_WIDE,
  getAllScenarios,
  getScenario,
  type ScenarioId,
} from "./scenarios.js";

// Check the fixture schedule independently of its offset helper and the host clock.
function atMinute(offset: number): number {
  return FROZEN_TIME_MS + offset * 60_000;
}

// §5.3's "pure brand zero-leak" acceptance line: none of these third-party
// brand words may appear anywhere in a scenario's rendered text.
const FORBIDDEN_BRAND_WORDS = ["T3", "OpenClaw", "OpenMaus", "Artifacts"];

/** Scenario ids §5.3 marks with `*` — must additionally carry the 820x1180 viewport. */
const NARROW_SCENARIO_IDS: ReadonlySet<ScenarioId> = new Set<ScenarioId>([
  "mw-engine-menu-esc",
  "mw-split-board",
  "mw-ensemble-all",
]);

function collectStrings(value: unknown, out: string[] = []): string[] {
  if (typeof value === "string") {
    out.push(value);
  } else if (Array.isArray(value)) {
    for (const item of value) {
      collectStrings(item, out);
    }
  } else if (value !== null && typeof value === "object") {
    for (const nested of Object.values(value as Record<string, unknown>)) {
      collectStrings(nested, out);
    }
  }
  return out;
}

describe("SCENARIO_IDS", () => {
  it("lists exactly the 12 §5.3 scenarios, in table order", () => {
    expect(SCENARIO_IDS).toEqual([
      "mw-home-recap",
      "mw-timeline-stream",
      "mw-tempo-chip",
      "mw-engine-menu-esc",
      "mw-approval-queue",
      "mw-ask-user",
      "mw-split-board",
      "mw-ensemble-all",
      "mw-side-by-side",
      "mw-diff-panel",
      "mw-offline-recover",
      "mw-lock-curtain",
    ]);
  });

  it("has 12 unique ids", () => {
    expect(new Set(SCENARIO_IDS).size).toBe(12);
  });
});

describe("getAllScenarios", () => {
  const all = getAllScenarios();

  it("returns all 12 scenarios", () => {
    expect(all).toHaveLength(12);
    expect(all.map((s) => s.id)).toEqual(SCENARIO_IDS);
  });

  it.each(SCENARIO_IDS)("%s has non-empty day+night themes and at least 2 viewports", (id) => {
    const scenario = all.find((s) => s.id === id)!;
    expect(scenario.themes).toEqual(["day", "night"]);
    expect(scenario.viewports.length).toBeGreaterThanOrEqual(2);
    expect(scenario.viewports).toContainEqual(VIEWPORT_WIDE);
    expect(scenario.viewports).toContainEqual(VIEWPORT_COMPACT);
  });

  it.each(SCENARIO_IDS)("%s has a non-empty Chinese title and coverage description", (id) => {
    const scenario = all.find((s) => s.id === id)!;
    expect(scenario.titleZh.length).toBeGreaterThan(0);
    expect(scenario.coverageZh.length).toBeGreaterThan(0);
  });

  it("only the three starred scenarios additionally carry the 820x1180 viewport", () => {
    for (const scenario of all) {
      const hasNarrow = scenario.viewports.some(
        (vp) => vp.width === VIEWPORT_NARROW.width && vp.height === VIEWPORT_NARROW.height,
      );
      expect(hasNarrow).toBe(NARROW_SCENARIO_IDS.has(scenario.id));
    }
  });

  it("carries zero forbidden third-party brand words anywhere in scenario text", () => {
    for (const scenario of all) {
      const haystack = [scenario.titleZh, scenario.coverageZh, ...collectStrings(scenario.content)].join("\n");
      for (const word of FORBIDDEN_BRAND_WORDS) {
        expect(haystack).not.toContain(word);
      }
    }
  });

  it("mw-ensemble-all renders more than 12 rows at one-minute intervals", () => {
    const scenario = all.find((s) => s.id === "mw-ensemble-all")!;
    const rows = (scenario.content as { rows: unknown[] }).rows;
    expect(Array.isArray(rows)).toBe(true);
    expect(rows.length).toBeGreaterThan(12);
    for (const [index, row] of rows.entries()) {
      expect(row).toMatchObject({ atMs: atMinute(index) });
    }
  });
});

describe("getScenario", () => {
  it("returns a fixture for every declared id", () => {
    for (const id of SCENARIO_IDS) {
      expect(getScenario(id).id).toBe(id);
    }
  });

  it("is deterministic: two calls for the same id are deep-equal", () => {
    const a = getScenario("mw-home-recap");
    const b = getScenario("mw-home-recap");
    expect(a).toEqual(b);
  });

  it("returns an independent deep copy each call (mutation does not leak back)", () => {
    const first = getScenario("mw-home-recap") as unknown as { content: { emptyStateHint: string } };
    first.content.emptyStateHint = "打乱了";
    const second = getScenario("mw-home-recap") as unknown as { content: { emptyStateHint: string } };
    expect(second.content.emptyStateHint).not.toBe("打乱了");
  });

  it("pins all timeline events to their declared minute offsets", () => {
    expect(getScenario("mw-timeline-stream").content).toMatchObject({
      messages: [{ atMs: atMinute(0) }, { atMs: atMinute(1) }],
      thinkingBlock: { atMs: atMinute(1) },
      toolCall: { atMs: atMinute(2) },
      commandOutput: { atMs: atMinute(3) },
      sessionReplacedDivider: { atMs: atMinute(4) },
    });
  });

  it("places the last online timestamp five minutes before the frozen instant", () => {
    expect(getScenario("mw-offline-recover").content.lastOnlineAtMs).toBe(atMinute(-5));
  });
});
