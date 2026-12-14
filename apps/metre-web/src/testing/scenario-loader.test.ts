import { describe, expect, it, vi } from "vitest";
import { FROZEN_TIME_MS } from "./frozen-clock.js";
import { SCENARIO_IDS, VIEWPORT_COMPACT, VIEWPORT_NARROW, VIEWPORT_WIDE } from "./scenarios.js";
import {
  isKnownScenarioId,
  listScenarioIds,
  loadScenarioFixture,
  parseScenarioQuery,
} from "./scenario-loader.js";

// Same §5.3 "pure brand zero-leak" acceptance line as scenarios.test.ts:
// none of these third-party brand words may appear anywhere in text this
// module touches or produces.
const FORBIDDEN_BRAND_WORDS = ["T3", "OpenClaw", "OpenMaus", "Artifacts"];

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

describe("listScenarioIds", () => {
  it("returns all 12 §5.3 scenario ids, in table order", () => {
    expect(listScenarioIds()).toEqual(SCENARIO_IDS);
  });
});

describe("isKnownScenarioId", () => {
  it("accepts every declared scenario id", () => {
    for (const id of SCENARIO_IDS) {
      expect(isKnownScenarioId(id)).toBe(true);
    }
  });

  it.each(["", "mw-unknown", "MW-HOME-RECAP", "mw-home-recap "])(
    "rejects %j",
    (candidate) => {
      expect(isKnownScenarioId(candidate)).toBe(false);
    },
  );
});

describe("parseScenarioQuery", () => {
  it("returns scenarioId: null with all defaults when the query string is empty", () => {
    const result = parseScenarioQuery("");
    expect(result).toEqual({
      ok: true,
      scenarioId: null,
      theme: "day",
      reducedMotion: false,
      highContrast: false,
      viewportHint: null,
    });
  });

  it("parses a full valid query string with a leading '?'", () => {
    const result = parseScenarioQuery(
      "?scenario=mw-lock-curtain&theme=night&reducedMotion=1&highContrast=1&viewport=1024x700",
    );
    expect(result).toEqual({
      ok: true,
      scenarioId: "mw-lock-curtain",
      theme: "night",
      reducedMotion: true,
      highContrast: true,
      viewportHint: "1024x700",
    });
  });

  it("parses a full valid query string without a leading '?'", () => {
    const result = parseScenarioQuery("scenario=mw-ask-user&theme=day");
    expect(result).toEqual({
      ok: true,
      scenarioId: "mw-ask-user",
      theme: "day",
      reducedMotion: false,
      highContrast: false,
      viewportHint: null,
    });
  });

  it("rejects an unknown scenario id without throwing", () => {
    const result = parseScenarioQuery("scenario=mw-does-not-exist");
    expect(result).toEqual({ ok: false, error: "unknown-scenario", rawValue: "mw-does-not-exist" });
  });

  it("rejects an out-of-enum theme value without throwing", () => {
    const result = parseScenarioQuery("scenario=mw-home-recap&theme=dusk");
    expect(result).toEqual({ ok: false, error: "invalid-theme", rawValue: "dusk" });
  });

  it("rejects an out-of-enum reducedMotion value without throwing", () => {
    const result = parseScenarioQuery("scenario=mw-home-recap&reducedMotion=yes");
    expect(result).toEqual({ ok: false, error: "invalid-reduced-motion", rawValue: "yes" });
  });

  it("rejects an out-of-enum highContrast value without throwing", () => {
    const result = parseScenarioQuery("scenario=mw-home-recap&highContrast=maybe");
    expect(result).toEqual({ ok: false, error: "invalid-high-contrast", rawValue: "maybe" });
  });

  it("carries zero forbidden third-party brand words in any error or value it can produce", () => {
    const probes = [
      "",
      "scenario=mw-home-recap",
      "scenario=bogus",
      "theme=bogus",
      "reducedMotion=bogus",
      "highContrast=bogus",
    ];
    for (const probe of probes) {
      const result = parseScenarioQuery(probe);
      const haystack = JSON.stringify(result);
      for (const word of FORBIDDEN_BRAND_WORDS) {
        expect(haystack).not.toContain(word);
      }
    }
  });
});

describe("loadScenarioFixture", () => {
  it("loads every declared scenario id", () => {
    for (const id of SCENARIO_IDS) {
      const snapshot = loadScenarioFixture(id);
      expect(snapshot.fixture.id).toBe(id);
    }
  });

  it("defaults to day theme, motion/contrast off, and the widest viewport", () => {
    const snapshot = loadScenarioFixture("mw-home-recap");
    expect(snapshot.theme).toBe("day");
    expect(snapshot.reducedMotion).toBe(false);
    expect(snapshot.highContrast).toBe(false);
    expect(snapshot.viewport).toEqual(VIEWPORT_WIDE);
  });

  it("honors explicit theme/reducedMotion/highContrast options", () => {
    const snapshot = loadScenarioFixture("mw-home-recap", {
      theme: "night",
      reducedMotion: true,
      highContrast: true,
    });
    expect(snapshot.theme).toBe("night");
    expect(snapshot.reducedMotion).toBe(true);
    expect(snapshot.highContrast).toBe(true);
  });

  it("matches a viewport hint by label when the scenario carries it", () => {
    const snapshot = loadScenarioFixture("mw-home-recap", { viewportHint: "1024x700" });
    expect(snapshot.viewport).toEqual(VIEWPORT_COMPACT);
  });

  it("matches the narrow viewport only on a starred scenario that carries it", () => {
    const snapshot = loadScenarioFixture("mw-split-board", { viewportHint: "820x1180" });
    expect(snapshot.viewport).toEqual(VIEWPORT_NARROW);
  });

  it("falls back to the widest viewport when the hint matches nothing on that scenario", () => {
    const snapshot = loadScenarioFixture("mw-home-recap", { viewportHint: "820x1180" });
    expect(snapshot.viewport).toEqual(VIEWPORT_WIDE);
  });

  it("falls back to the widest viewport when no hint is given", () => {
    const snapshot = loadScenarioFixture("mw-diff-panel");
    expect(snapshot.viewport).toEqual(VIEWPORT_WIDE);
  });

  it.each([0, 500, 60_000, 86_400_000])(
    "pins every snapshot with the wall clock at +%i ms",
    (offset) => {
      // A capture can freeze the wall clock at the very same instant as the fixture.
      const now = vi.spyOn(Date, "now").mockReturnValue(FROZEN_TIME_MS + offset);
      try {
        for (const id of SCENARIO_IDS) {
          expect(loadScenarioFixture(id).frozenAtMs, id).toBe(FROZEN_TIME_MS);
        }
      } finally {
        now.mockRestore();
      }
    },
  );

  it("is deterministic: two calls for the same id and options are deep-equal", () => {
    const a = loadScenarioFixture("mw-timeline-stream", { theme: "night" });
    const b = loadScenarioFixture("mw-timeline-stream", { theme: "night" });
    expect(a).toEqual(b);
  });

  it("returns an independent deep copy each call (mutation does not leak back)", () => {
    const first = loadScenarioFixture("mw-home-recap") as unknown as {
      fixture: { content: { emptyStateHint: string } };
    };
    first.fixture.content.emptyStateHint = "打乱了";
    const second = loadScenarioFixture("mw-home-recap") as unknown as {
      fixture: { content: { emptyStateHint: string } };
    };
    expect(second.fixture.content.emptyStateHint).not.toBe("打乱了");
  });

  it("carries zero forbidden third-party brand words in any loaded snapshot", () => {
    for (const id of SCENARIO_IDS) {
      const snapshot = loadScenarioFixture(id);
      const haystack = [
        snapshot.fixture.titleZh,
        snapshot.fixture.coverageZh,
        ...collectStrings(snapshot.fixture.content),
      ].join("\n");
      for (const word of FORBIDDEN_BRAND_WORDS) {
        expect(haystack).not.toContain(word);
      }
    }
  });
});
