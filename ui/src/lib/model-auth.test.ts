// Control UI tests cover model auth monitoring helpers.
import { describe, expect, it, vi } from "vitest";
import { isMonitoredAuthProvider, loadModelAuthStatus } from "./model-auth.ts";

function provider(partial: Record<string, unknown>) {
  return { provider: "p", ...partial } as never;
}

describe("isMonitoredAuthProvider", () => {
  it("monitors providers whose status is missing", () => {
    expect(isMonitoredAuthProvider(provider({ status: "missing" }))).toBe(true);
  });

  it("monitors providers with an oauth profile", () => {
    expect(
      isMonitoredAuthProvider(
        provider({ status: "ok", profiles: [{ type: "api_key" }, { type: "oauth" }] }),
      ),
    ).toBe(true);
  });

  it("does not monitor api-key-only providers", () => {
    expect(
      isMonitoredAuthProvider(provider({ status: "ok", profiles: [{ type: "api_key" }] })),
    ).toBe(false);
  });

  it("does not monitor providers without a profiles array", () => {
    expect(isMonitoredAuthProvider(provider({ status: "ok" }))).toBe(false);
    expect(isMonitoredAuthProvider(provider({ status: "ok", profiles: [] }))).toBe(false);
  });
});

describe("loadModelAuthStatus", () => {
  it("requests models.authStatus without refresh by default", async () => {
    const result = { ts: 5, providers: [] };
    const request = vi.fn().mockResolvedValue(result);
    expect(await loadModelAuthStatus({ request } as never)).toBe(result);
    expect(request).toHaveBeenCalledWith("models.authStatus", {});
  });

  it("passes refresh: true when requested", async () => {
    const request = vi.fn().mockResolvedValue({ ts: 1, providers: [] });
    await loadModelAuthStatus({ request } as never, { refresh: true });
    expect(request).toHaveBeenCalledWith("models.authStatus", { refresh: true });
  });

  it("falls back to an empty status when the server returns nothing", async () => {
    const request = vi.fn().mockResolvedValue(undefined);
    expect(await loadModelAuthStatus({ request } as never)).toEqual({ ts: 0, providers: [] });
  });
});
