// Health check adapter tests cover split/run normalization and repair preview semantics.
import { describe, expect, it, vi } from "vitest";
import { defineSplitHealthCheck, normalizeHealthCheck } from "./health-check-adapter.js";
import type { HealthCheckRunContext } from "./health-check-runner-types.js";
import type { HealthFinding } from "./health-checks.js";

const finding: HealthFinding = { checkId: "t/a", severity: "warning", message: "m" };

function ctx(overrides: Partial<HealthCheckRunContext> = {}): HealthCheckRunContext {
  return {
    mode: "lint",
    runtime: {} as HealthCheckRunContext["runtime"],
    cfg: {} as HealthCheckRunContext["cfg"],
    repair: false,
    ...overrides,
  };
}

describe("defineSplitHealthCheck", () => {
  it("copies metadata and marks the split contract", () => {
    const check = defineSplitHealthCheck({
      id: "t/a",
      kind: "plugin",
      description: "d",
      source: "src",
      defaultEnabled: false,
      detect: async () => [],
    });
    expect(check).toMatchObject({
      id: "t/a",
      kind: "plugin",
      description: "d",
      source: "src",
      defaultEnabled: false,
      sourceContract: "split",
      repair: undefined,
    });
  });

  it("run() returns only findings when there is no repair function", async () => {
    const check = defineSplitHealthCheck({
      id: "t/a",
      kind: "core",
      description: "d",
      detect: async () => [finding],
    });
    expect(await check.run(ctx({ repair: true }))).toEqual({ findings: [finding] });
  });

  it("run() skips repair when there are no findings", async () => {
    const repair = vi.fn(async () => ({ changes: ["x"] }));
    const check = defineSplitHealthCheck({
      id: "t/a",
      kind: "core",
      description: "d",
      detect: async () => [],
      repair,
    });
    expect(await check.run(ctx({ repair: true }))).toEqual({ findings: [] });
    expect(repair).not.toHaveBeenCalled();
  });

  it("run() skips repair when neither repair nor previewRepair is set", async () => {
    const repair = vi.fn(async () => ({ changes: ["x"] }));
    const check = defineSplitHealthCheck({
      id: "t/a",
      kind: "core",
      description: "d",
      detect: async () => [finding],
      repair,
    });
    expect(await check.run(ctx())).toEqual({ findings: [finding] });
    expect(repair).not.toHaveBeenCalled();
  });

  it("run() previews repair as a dry run and reports repairable status", async () => {
    const repair = vi.fn(async () => ({
      changes: ["c"],
      config: { marker: 1 } as never,
      warnings: ["w"],
    }));
    const check = defineSplitHealthCheck({
      id: "t/a",
      kind: "core",
      description: "d",
      detect: async () => [finding],
      repair,
    });
    const result = await check.run(ctx({ previewRepair: true, diff: true }));
    expect(repair.mock.calls[0]?.[0]).toMatchObject({ mode: "fix", dryRun: true, diff: true });
    expect(result.status).toBe("repairable");
    expect(result.config).toBeUndefined();
    expect(result.changes).toEqual(["c"]);
    expect(result.warnings).toEqual(["w"]);
  });

  it("run() applies repair, returning config and the repair status", async () => {
    const config = { marker: 2 } as never;
    const repair = vi.fn(async () => ({
      changes: ["c"],
      config,
      status: "repaired" as const,
      reason: "ok",
    }));
    const check = defineSplitHealthCheck({
      id: "t/a",
      kind: "core",
      description: "d",
      detect: async () => [finding],
      repair,
    });
    const result = await check.run(ctx({ repair: true }));
    expect(repair.mock.calls[0]?.[0]).toMatchObject({ dryRun: false, diff: false });
    expect(result).toMatchObject({ config, status: "repaired", reason: "ok", changes: ["c"] });
  });

  it("repair wrapper falls back to an empty result when repair is absent", async () => {
    const check = defineSplitHealthCheck({
      id: "t/a",
      kind: "core",
      description: "d",
      detect: async () => [],
      repair: async () => ({ changes: ["z"] }),
    });
    expect(await check.repair?.({} as never, [])).toEqual({ changes: ["z"] });
  });
});

describe("normalizeHealthCheck", () => {
  it("wraps split checks", () => {
    const check = normalizeHealthCheck({
      id: "t/s",
      kind: "plugin",
      description: "d",
      detect: async () => [],
    });
    expect(check.sourceContract).toBe("split");
  });

  it("wraps run-only checks and derives detect() with repair disabled", async () => {
    const run = vi.fn(async (c: HealthCheckRunContext) => ({
      findings: c.repair ? [] : [finding],
    }));
    const check = normalizeHealthCheck({ id: "t/r", kind: "plugin", description: "d", run });
    expect(check.sourceContract).toBe("run");
    expect(await check.detect(ctx({ repair: true }))).toEqual([finding]);
    expect(run.mock.calls[0]?.[0].repair).toBe(false);
  });

  it("detect() returns an empty list when run() yields no findings", async () => {
    const check = normalizeHealthCheck({
      id: "t/r",
      kind: "plugin",
      description: "d",
      run: async () => ({}),
    });
    expect(await check.detect(ctx())).toEqual([]);
  });

  it("returns already-registered checks unchanged", () => {
    const registered = defineSplitHealthCheck({
      id: "t/x",
      kind: "core",
      description: "d",
      detect: async () => [],
    });
    expect(normalizeHealthCheck(registered)).toBe(registered);
  });

  it("throws when neither run() nor detect() is defined", () => {
    expect(() =>
      normalizeHealthCheck({ id: "t/bad", kind: "core", description: "d" } as never),
    ).toThrow("health check t/bad must define run() or detect()");
  });
});
