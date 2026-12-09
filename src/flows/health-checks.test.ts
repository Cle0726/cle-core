// Health check contract tests cover severity parsing and threshold comparison.
import { describe, expect, it } from "vitest";
import {
  HEALTH_FINDING_SEVERITY_RANK,
  healthFindingMeetsSeverity,
  parseHealthFindingSeverity,
  type HealthFindingSeverity,
} from "./health-checks.js";

describe("parseHealthFindingSeverity", () => {
  it.each(["info", "warning", "error"] as const)("accepts %s", (value) => {
    expect(parseHealthFindingSeverity(value)).toBe(value);
  });

  it.each([undefined, "", "WARNING", "fatal", " info"])("rejects %j", (value) => {
    expect(parseHealthFindingSeverity(value)).toBeNull();
  });
});

describe("HEALTH_FINDING_SEVERITY_RANK", () => {
  it("orders info < warning < error", () => {
    expect(HEALTH_FINDING_SEVERITY_RANK.info).toBeLessThan(HEALTH_FINDING_SEVERITY_RANK.warning);
    expect(HEALTH_FINDING_SEVERITY_RANK.warning).toBeLessThan(HEALTH_FINDING_SEVERITY_RANK.error);
  });
});

describe("healthFindingMeetsSeverity", () => {
  const levels: HealthFindingSeverity[] = ["info", "warning", "error"];

  it("compares every severity pair against the threshold", () => {
    for (const [i, severity] of levels.entries()) {
      for (const [j, min] of levels.entries()) {
        expect(healthFindingMeetsSeverity({ severity }, min)).toBe(i >= j);
      }
    }
  });
});
