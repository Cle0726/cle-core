// Control UI tests cover session create param resolution and request.
import { describe, expect, it, vi } from "vitest";
import { requestSessionCreate, resolveSessionCreateParams } from "./create.ts";

describe("resolveSessionCreateParams", () => {
  it("returns empty params for blank input", () => {
    expect(resolveSessionCreateParams()).toEqual({});
    expect(resolveSessionCreateParams("  ", " ")).toEqual({});
  });

  it("treats 'unknown' session keys as no parent", () => {
    expect(resolveSessionCreateParams("Unknown")).toEqual({});
  });

  it("trims agentId and parent session key", () => {
    expect(resolveSessionCreateParams(" main ", " a1 ")).toEqual({
      agentId: "a1",
      parentSessionKey: "main",
      emitCommandHooks: true,
    });
  });
});

describe("requestSessionCreate", () => {
  it("returns the trimmed key from sessions.create", async () => {
    const request = vi.fn().mockResolvedValue({ key: " k1 " });
    await expect(requestSessionCreate({ request } as never, { label: "x" })).resolves.toBe("k1");
    expect(request).toHaveBeenCalledWith("sessions.create", { label: "x" });
  });

  it("throws when no key is returned", async () => {
    const request = vi.fn().mockResolvedValue({});
    await expect(requestSessionCreate({ request } as never)).rejects.toThrow(
      "sessions.create returned no key",
    );
  });
});
