import { describe, expect, it } from "vitest";
import { loadScenarioFixture, parseScenarioQuery } from "./scenario-loader.js";
import { SCENARIO_IDS, getScenario, type ScenarioId, type ScenarioTheme } from "./scenarios.js";

// K8-3 §5.2–5.3: do not derive expected labels or dimensions from the fixture constants.
// A typo shared by the fixture and the loader must not change the acceptance matrix.
const wide = { width: 1440, height: 900, label: "1440x900" };
const compact = { width: 1024, height: 700, label: "1024x700" };
const narrow = { width: 820, height: 1180, label: "820x1180" };
const narrowIds = new Set<ScenarioId>(["mw-engine-menu-esc", "mw-split-board", "mw-ensemble-all"]);

function viewportFromQuery(id: ScenarioId, theme: ScenarioTheme, hint?: string) {
  const params = new URLSearchParams({ scenario: id, theme });
  if (hint !== undefined) {
    params.set("viewport", hint);
  }
  const parsed = parseScenarioQuery(`?${params}`);
  if (!parsed.ok || parsed.scenarioId === null) {
    throw new Error(`Rejected scenario query: ${params}`);
  }
  expect(parsed.scenarioId).toBe(id);
  expect(parsed.theme).toBe(theme);
  expect(parsed.viewportHint).toBe(hint ?? null);
  const snapshot = loadScenarioFixture(parsed.scenarioId, parsed);
  expect(snapshot.fixture.id).toBe(id);
  expect(snapshot.theme).toBe(theme);
  return snapshot.viewport;
}

describe.each(SCENARIO_IDS)("%s viewport matrix", (id) => {
  const required = narrowIds.has(id) ? [wide, compact, narrow] : [wide, compact];

  it("declares exactly the required viewports without duplicates", () => {
    const { viewports } = getScenario(id);
    expect(viewports).toHaveLength(required.length);
    expect(viewports).toEqual(expect.arrayContaining(required));
  });

  it.each(["day", "night"] as const)(
    "resolves every %s viewport through the URL query",
    (theme) => {
      for (const viewport of required) {
        expect(viewportFromQuery(id, theme, viewport.label)).toEqual(viewport);
      }
      // An omitted, malformed or unsupported hint must select the widest viewport.
      expect(viewportFromQuery(id, theme)).toEqual(wide);
      expect(viewportFromQuery(id, theme, "1024x700-extra")).toEqual(wide);
      if (!narrowIds.has(id)) {
        expect(viewportFromQuery(id, theme, narrow.label)).toEqual(wide);
      }
    },
  );
});
