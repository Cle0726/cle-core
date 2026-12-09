// Control UI tests cover gateway diagnostics loading.
import { describe, expect, it, vi } from "vitest";
import type { GatewayBrowserClient } from "../api/gateway.ts";
import { loadGatewayDiagnostics } from "./gateway-diagnostics.ts";

function makeClient(responses: Record<string, unknown>) {
  const request = vi.fn(async (method: string) => responses[method]);
  return { client: { request } as unknown as GatewayBrowserClient, request };
}

describe("loadGatewayDiagnostics", () => {
  it("requests all four methods and shapes the snapshot", async () => {
    const { client, request } = makeClient({
      status: { ok: 1 },
      health: { ok: 2 },
      "models.list": { models: [{ id: "m1" }] },
      "last-heartbeat": { ts: 5 },
    });
    const snap = await loadGatewayDiagnostics(client);
    expect(request.mock.calls.map((c) => c[0]).toSorted()).toEqual([
      "health",
      "last-heartbeat",
      "models.list",
      "status",
    ]);
    expect(snap.models).toEqual([{ id: "m1" }]);
    expect(snap.heartbeat).toEqual({ ts: 5 });
    expect(snap.status).toEqual({ ok: 1 });
  });

  it("defaults models to an empty array when the payload is malformed", async () => {
    const a = await loadGatewayDiagnostics(makeClient({ "models.list": undefined }).client);
    const b = await loadGatewayDiagnostics(makeClient({ "models.list": { models: "x" } }).client);
    expect(a.models).toEqual([]);
    expect(b.models).toEqual([]);
  });

  it("rejects when any request fails", async () => {
    const client = {
      request: vi.fn(async (m: string) => {
        if (m === "health") {
          throw new Error("down");
        }
        return {};
      }),
    } as unknown as GatewayBrowserClient;
    await expect(loadGatewayDiagnostics(client)).rejects.toThrow("down");
  });
});
