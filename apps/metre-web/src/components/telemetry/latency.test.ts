import { describe, expect, it } from "vitest";
import {
  formatLatencyMs,
  latencySampleFromEvent,
  pushLatencySample,
  summarizeLatency,
} from "./latency.js";
import type { LatencySample } from "./latency.js";

describe("latencySampleFromEvent", () => {
  it("keeps the total but drops a first token arriving after completion", () => {
    expect(latencySampleFromEvent({ startedAt: 100, firstTokenAt: 400, completedAt: 300 }))
      .toEqual({ firstTokenMs: null, totalMs: 200 });
    expect(latencySampleFromEvent({ firstTokenMs: 201, totalMs: 200 }))
      .toEqual({ firstTokenMs: null, totalMs: 200 });
  });

  it("excludes impossible first-token readings from summaries of stored samples", () => {
    expect(summarizeLatency([
      { firstTokenMs: 500, totalMs: 100 },
      { firstTokenMs: 200, totalMs: 200 },
    ])).toMatchObject({ sampleCount: 2, avgFirstTokenMs: 200, avgTotalMs: 150 });
  });

  it("derives totalMs and firstTokenMs from timestamps", () => {
    const sample = latencySampleFromEvent({ startedAt: 1000, firstTokenAt: 1200, completedAt: 1900 });
    expect(sample).toEqual({ firstTokenMs: 200, totalMs: 900 });
  });

  it("prefers explicit totalMs/firstTokenMs over derived timestamps", () => {
    const sample = latencySampleFromEvent({
      startedAt: 1000,
      completedAt: 1900,
      totalMs: 500,
      firstTokenMs: 50,
    });
    expect(sample).toEqual({ firstTokenMs: 50, totalMs: 500 });
  });

  it("returns null when a valid total duration cannot be derived", () => {
    expect(latencySampleFromEvent({})).toBeNull();
    expect(latencySampleFromEvent({ startedAt: 1000 })).toBeNull();
    expect(latencySampleFromEvent({ startedAt: 1000, completedAt: 500 })).toBeNull();
  });

  it("returns null firstTokenMs when it cannot be derived, without discarding the total", () => {
    const sample = latencySampleFromEvent({ startedAt: 1000, completedAt: 1900 });
    expect(sample).toEqual({ firstTokenMs: null, totalMs: 900 });
  });

  it("ignores extraneous fields on the payload (no pass-through)", () => {
    const sample = latencySampleFromEvent({
      startedAt: 1000,
      completedAt: 1900,
      apiKey: "secret-should-not-appear",
      note: "free text",
    });
    expect(sample).toEqual({ firstTokenMs: null, totalMs: 900 });
    expect(Object.keys(sample ?? {})).toEqual(["firstTokenMs", "totalMs"]);
  });

  it("rejects a negative or non-finite totalMs", () => {
    expect(latencySampleFromEvent({ totalMs: -5 })).toBeNull();
    expect(latencySampleFromEvent({ totalMs: Infinity })).toBeNull();
  });
});

describe("pushLatencySample", () => {
  it("appends without mutating the input array", () => {
    const original: LatencySample[] = [{ firstTokenMs: 10, totalMs: 100 }];
    const next = pushLatencySample(original, { firstTokenMs: 20, totalMs: 200 }, 5);
    expect(original).toHaveLength(1);
    expect(next).toHaveLength(2);
  });

  it("evicts the oldest entries once maxSize is exceeded", () => {
    let window: LatencySample[] = [];
    for (let i = 0; i < 5; i++) {
      window = pushLatencySample(window, { firstTokenMs: i, totalMs: i * 10 }, 3);
    }
    expect(window).toHaveLength(3);
    expect(window.map((s) => s.totalMs)).toEqual([20, 30, 40]);
  });
});

describe("summarizeLatency", () => {
  it("returns null stats on an empty window", () => {
    expect(summarizeLatency([])).toEqual({
      sampleCount: 0,
      avgFirstTokenMs: null,
      avgTotalMs: null,
      p95TotalMs: null,
    });
  });

  it("averages only samples that reported a first-token time", () => {
    const window: LatencySample[] = [
      { firstTokenMs: 100, totalMs: 1000 },
      { firstTokenMs: null, totalMs: 2000 },
      { firstTokenMs: 300, totalMs: 3000 },
    ];
    const summary = summarizeLatency(window);
    expect(summary.sampleCount).toBe(3);
    expect(summary.avgFirstTokenMs).toBe(200);
    expect(summary.avgTotalMs).toBeCloseTo(2000);
  });

  it("computes a 95th-percentile total duration", () => {
    const window: LatencySample[] = Array.from({ length: 20 }, (_, i) => ({
      firstTokenMs: null,
      totalMs: (i + 1) * 100,
    }));
    const summary = summarizeLatency(window);
    expect(summary.p95TotalMs).toBe(1900);
  });
});

describe("formatLatencyMs", () => {
  it("renders em dash for null/undefined/non-finite/negative", () => {
    expect(formatLatencyMs(null)).toBe("—");
    expect(formatLatencyMs(undefined)).toBe("—");
    expect(formatLatencyMs(Number.NaN)).toBe("—");
    expect(formatLatencyMs(-1)).toBe("—");
  });

  it("renders sub-second durations as whole milliseconds", () => {
    expect(formatLatencyMs(0)).toBe("0ms");
    expect(formatLatencyMs(999)).toBe("999ms");
    expect(formatLatencyMs(42.6)).toBe("43ms");
  });

  it("renders durations at or above a second in seconds, trimming trailing .0", () => {
    expect(formatLatencyMs(1000)).toBe("1s");
    expect(formatLatencyMs(1500)).toBe("1.5s");
    expect(formatLatencyMs(12345)).toBe("12.3s");
  });
});
