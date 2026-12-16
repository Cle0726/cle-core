/** Gateway pinkie.metreWeb.status / pinkie.metreWeb.set method tests. */
import { describe, expect, it, vi } from "vitest";
import type { GatewayRequestHandlerOptions } from "./types.js";

const mocks = vi.hoisted(() => ({
  loadMetreWebConfig: vi.fn(async () => ({ enabled: false, updatedAtMs: 0 })),
  setMetreWebEnabled: vi.fn(async (enabled: boolean) => ({ enabled, updatedAtMs: 123 })),
}));

vi.mock("../../infra/metre-web-preference.js", () => ({
  loadMetreWebConfig: mocks.loadMetreWebConfig,
  setMetreWebEnabled: mocks.setMetreWebEnabled,
}));

import { metreWebPreferenceHandlers } from "./metre-web-preference.js";

function makeRequest(params: Record<string, unknown> = {}) {
  const respond = vi.fn();
  return {
    request: {
      params,
      respond,
    } as unknown as GatewayRequestHandlerOptions,
    respond,
  };
}

describe("pinkie.metreWeb.status", () => {
  it("returns the persisted preference", async () => {
    mocks.loadMetreWebConfig.mockResolvedValueOnce({ enabled: true, updatedAtMs: 42 });
    const { request, respond } = makeRequest();

    await metreWebPreferenceHandlers["pinkie.metreWeb.status"](request);

    expect(respond).toHaveBeenCalledWith(true, { enabled: true });
  });
});

describe("pinkie.metreWeb.set", () => {
  it("rejects a missing or non-boolean enabled field", async () => {
    const { request, respond } = makeRequest({ enabled: "true" });

    await metreWebPreferenceHandlers["pinkie.metreWeb.set"](request);

    expect(mocks.setMetreWebEnabled).not.toHaveBeenCalled();
    const [ok, payload, error] = respond.mock.calls[0] ?? [];
    expect(ok).toBe(false);
    expect(payload).toBeUndefined();
    expect(error?.message).toContain("enabled: boolean");
  });

  it("persists the requested value and echoes it back", async () => {
    const { request, respond } = makeRequest({ enabled: true });

    await metreWebPreferenceHandlers["pinkie.metreWeb.set"](request);

    expect(mocks.setMetreWebEnabled).toHaveBeenCalledWith(true);
    expect(respond).toHaveBeenCalledWith(true, { enabled: true });
  });
});
