/* @vitest-environment jsdom */
import { LitElement } from "lit";
import { afterEach, expect, it, vi } from "vitest";
import type { MetreAppModel } from "../components/metre-app.js";
import { install } from "./842-recap-telemetry.js";

class RecapTestHost extends LitElement {
  static override properties = { model: { attribute: false } };
  declare model: Pick<MetreAppModel, "rpc" | "sessions" | "lockStatus" | "connection">;
  readonly recap = install(this);
}

customElements.define("recap-842-test-host", RecapTestHost);
afterEach(() => document.querySelector("recap-842-test-host")?.remove());

it("never exposes the previous RPC's snapshot or refetches while locked", async () => {
  const payload = (used: number) => ({
    totals: { input: 1, output: 2 },
    latency: { sampleCount: 1, avgTotalMs: 3 },
    context: { used, limit: 100 },
    sessions: [{ key: "first" }],
  });
  const first = vi.fn(async () => payload(20));
  const second = vi.fn(async () => payload(80));
  const host = document.createElement("recap-842-test-host") as RecapTestHost;
  host.model = {
    rpc: { request: first },
    sessions: [{ key: "first", label: "First" }],
    connection: "connected",
  };
  document.body.appendChild(host);
  const used = () => host.recap.fields()?.telemetrySummary?.context?.used;
  await vi.waitFor(() => expect(used()).toBe(20));

  host.model = { ...host.model, rpc: { request: second } };
  expect(host.recap.fields()).toBeUndefined();
  await vi.waitFor(() => expect(used()).toBe(80));
  host.model = {
    ...host.model,
    lockStatus: { locked: true, required: true, unlocked: false, lockedUntil: 0, configured: true },
  };
  await host.updateComplete;
  expect(host.recap.fields()).toBeUndefined();
  const now = Date.now.bind(Date);
  const clock = vi.spyOn(Date, "now").mockImplementation(() => now() + 60_000);
  try {
    host.recap.notifyThreadEvent();
    expect(second).toHaveBeenCalledTimes(1);
  } finally {
    clock.mockRestore();
  }

  host.model = { ...host.model, lockStatus: null };
  await vi.waitFor(() => expect(second).toHaveBeenCalledTimes(2));
  expect(used()).toBe(80);
  expect(first).toHaveBeenCalledTimes(1);
});

it("requests a calendar month and projects the gateway's aggregate cost and latency", async () => {
  const request = vi.fn(async (_method: string, params: Readonly<Record<string, unknown>>) => {
    if ("month" in params || "sessions" in params) {
      throw new Error("additional properties are not allowed");
    }
    return {
      sessions: [{ key: "first", usage: { input: 11, output: 22, totalCost: 0.12 } }],
      totals: { input: 11, output: 22, cacheRead: 4, cacheWrite: 0, totalCost: 0.12 },
      aggregates: { latency: { count: 3, avgMs: 124, p95Ms: 240 } },
    };
  });
  const clock = vi.spyOn(Date, "now").mockReturnValue(new Date(2024, 1, 15, 12).getTime());
  const host = document.createElement("recap-842-test-host") as RecapTestHost;
  try {
    host.model = { rpc: { request }, sessions: [{ key: "first" }], connection: "connected" };
    document.body.append(host);
    await host.updateComplete;
    expect(request).toHaveBeenCalledWith("sessions.usage", expect.objectContaining({
      startDate: "2024-02-01", endDate: "2024-02-29", mode: "specific",
      utcOffset: expect.stringMatching(/^UTC[+-]\d{1,2}(:\d{2})?$/),
    }));
    await vi.waitFor(() => expect(host.recap.fields()?.recap?.lines.join(" ")).toContain("37 tokens"));
    expect(host.recap.fields()?.recap?.lines.join(" ")).toContain("$0.12");
    expect(host.recap.fields()?.telemetrySummary).toMatchObject({
      usage: { input: 11, output: 22, costUsd: 0.12 },
      latency: { sampleCount: 3, avgTotalMs: 124, p95TotalMs: 240, avgFirstTokenMs: null },
    });
    host.recap.notifyThreadEvent();
    expect(request).toHaveBeenCalledTimes(1);
  } finally {
    clock.mockRestore();
  }
});

it("keeps aggregate totals and qualifies the count when the gateway fills the page", async () => {
  const host = document.createElement("recap-842-test-host") as RecapTestHost;
  const request = vi.fn(async (_method: string, params: Readonly<Record<string, unknown>>) => ({
    sessions: Array.from({ length: Number(params.limit) }, (_, i) => ({ key: String(i), usage: { input: 1 } })),
    totals: { input: 701, output: 0, totalCost: 0 },
  }));
  host.model = { rpc: { request }, sessions: [{ key: "1" }], connection: "connected" };
  document.body.append(host);
  await vi.waitFor(() => expect(host.recap.fields()?.recap?.lines[0]).toContain("至少有 500 个会话，消耗 701 tokens"));
  expect(host.recap.fields()?.telemetrySummary).toBeNull();
});
