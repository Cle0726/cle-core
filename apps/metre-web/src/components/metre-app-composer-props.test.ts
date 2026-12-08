import { describe, expect, it } from "vitest";
import { composerConnectionState, composerUsageRatio, type MetreTelemetrySummary } from "./metre-app.js";

function summaryWith(context: MetreTelemetrySummary["context"]): MetreTelemetrySummary {
  return {
    usage: {} as MetreTelemetrySummary["usage"],
    latency: {} as MetreTelemetrySummary["latency"],
    context,
  };
}

describe("composerUsageRatio", () => {
  it("is 0 while no telemetry or context reading is wired", () => {
    expect(composerUsageRatio(undefined)).toBe(0);
    expect(composerUsageRatio(null)).toBe(0);
    expect(composerUsageRatio(summaryWith(null))).toBe(0);
  });

  it("is used / limit for a real context reading", () => {
    const ratio = composerUsageRatio(
      summaryWith({ used: 26_000, limit: 200_000, approximate: false, compactionBudget: null }),
    );
    expect(ratio).toBeCloseTo(0.13, 5);
  });

  it("clamps into [0, 1] and ignores a non-positive limit", () => {
    expect(
      composerUsageRatio(
        summaryWith({ used: 300, limit: 200, approximate: true, compactionBudget: null }),
      ),
    ).toBe(1);
    expect(
      composerUsageRatio(
        summaryWith({ used: -5, limit: 200, approximate: true, compactionBudget: null }),
      ),
    ).toBe(0);
    expect(
      composerUsageRatio(summaryWith({ used: 10, limit: 0, approximate: true, compactionBudget: null })),
    ).toBe(0);
  });
});

describe("composerConnectionState", () => {
  it("maps the live connection status onto the bar's two-state dot", () => {
    expect(composerConnectionState("online")).toBe("online");
    expect(composerConnectionState("reconnecting")).toBe("offline");
    expect(composerConnectionState("offline")).toBe("offline");
  });
});
