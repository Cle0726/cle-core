// Control UI tests cover session usage request builders.
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  buildSessionUsageDateParams,
  requestSessionUsage,
  requestSessionUsageLogs,
  requestSessionUsageTimeSeries,
} from "./usage.ts";

afterEach(() => {
  vi.restoreAllMocks();
});

describe("buildSessionUsageDateParams", () => {
  it("returns utc mode for utc", () => {
    expect(buildSessionUsageDateParams("utc")).toEqual({ mode: "utc" });
  });

  it.each([
    [0, "UTC+0"],
    [-480, "UTC+8"],
    [300, "UTC-5"],
    [-330, "UTC+5:30"],
    [210, "UTC-3:30"],
  ])("formats local offset %i as %s", (offset, expected) => {
    vi.spyOn(Date.prototype, "getTimezoneOffset").mockReturnValue(offset);
    expect(buildSessionUsageDateParams("local")).toEqual({
      mode: "specific",
      utcOffset: expected,
    });
  });
});

describe("requestSessionUsage", () => {
  const query = { startDate: "2026-01-01", endDate: "2026-01-02" } as const;

  it("queries all agents for instance scope", async () => {
    const request = vi.fn().mockResolvedValue({ ok: true });
    await requestSessionUsage({ request } as never, {
      ...query,
      scope: "instance",
      timeZone: "utc",
    });
    expect(request).toHaveBeenCalledWith("sessions.usage", {
      startDate: "2026-01-01",
      endDate: "2026-01-02",
      agentScope: "all",
      mode: "utc",
      groupBy: "instance",
      includeHistorical: false,
      limit: 1000,
      includeContextWeight: true,
    });
  });

  it("scopes to an agent and includes history for family scope", async () => {
    const request = vi.fn().mockResolvedValue({});
    await requestSessionUsage({ request } as never, {
      ...query,
      scope: "family",
      timeZone: "utc",
      agentId: "a1",
    });
    const params = request.mock.calls[0][1];
    expect(params.agentId).toBe("a1");
    expect(params).not.toHaveProperty("agentScope");
    expect(params.includeHistorical).toBe(true);
    expect(params.groupBy).toBe("family");
  });
});

describe("session usage detail requests", () => {
  it("maps an undefined timeseries result to null", async () => {
    const request = vi.fn().mockResolvedValue(undefined);
    await expect(requestSessionUsageTimeSeries({ request } as never, "k")).resolves.toBeNull();
    expect(request).toHaveBeenCalledWith("sessions.usage.timeseries", { key: "k" });
  });

  it("passes through a timeseries result", async () => {
    const series = { points: [] };
    const request = vi.fn().mockResolvedValue(series);
    await expect(requestSessionUsageTimeSeries({ request } as never, "k")).resolves.toBe(series);
  });

  it("requests logs with a limit", async () => {
    const request = vi.fn().mockResolvedValue({ logs: [] });
    await requestSessionUsageLogs({ request } as never, "k");
    expect(request).toHaveBeenCalledWith("sessions.usage.logs", { key: "k", limit: 1000 });
  });
});
