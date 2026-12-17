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
