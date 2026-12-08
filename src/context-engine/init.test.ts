import { beforeEach, describe, expect, it, vi } from "vitest";

const { registerLegacyMock } = vi.hoisted(() => ({ registerLegacyMock: vi.fn() }));

vi.mock("./legacy.registration.js", () => ({
  registerLegacyContextEngine: registerLegacyMock,
}));

describe("ensureContextEnginesInitialized", () => {
  beforeEach(() => {
    registerLegacyMock.mockClear();
    vi.resetModules();
  });

  it("registers the legacy engine on first call", async () => {
    const { ensureContextEnginesInitialized } = await import("./init.js");
    ensureContextEnginesInitialized();
    expect(registerLegacyMock).toHaveBeenCalledTimes(1);
  });

  it("is idempotent across repeated calls", async () => {
    const { ensureContextEnginesInitialized } = await import("./init.js");
    ensureContextEnginesInitialized();
    ensureContextEnginesInitialized();
    ensureContextEnginesInitialized();
    expect(registerLegacyMock).toHaveBeenCalledTimes(1);
  });

  it("re-registers after a module reset", async () => {
    const first = await import("./init.js");
    first.ensureContextEnginesInitialized();
    vi.resetModules();
    const second = await import("./init.js");
    second.ensureContextEnginesInitialized();
    expect(registerLegacyMock).toHaveBeenCalledTimes(2);
  });
});
