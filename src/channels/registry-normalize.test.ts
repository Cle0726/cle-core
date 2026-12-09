// Registry normalize tests cover channel id alias resolution via the registry lookup.
import { beforeEach, describe, expect, it, vi } from "vitest";

const lookup = vi.hoisted(() => ({ findRegisteredChannelPluginEntry: vi.fn() }));
vi.mock("./registry-lookup.js", () => lookup);

import { normalizeAnyChannelId } from "./registry-normalize.js";

describe("normalizeAnyChannelId", () => {
  beforeEach(() => {
    lookup.findRegisteredChannelPluginEntry.mockReset();
  });

  it.each([undefined, null, "", "   "])("returns null for blank input %j", (raw) => {
    expect(normalizeAnyChannelId(raw)).toBeNull();
    expect(lookup.findRegisteredChannelPluginEntry).not.toHaveBeenCalled();
  });

  it("lowercases input and returns the canonical plugin id", () => {
    lookup.findRegisteredChannelPluginEntry.mockReturnValue({ plugin: { id: "telegram" } });
    expect(normalizeAnyChannelId("  TG ")).toBe("telegram");
    expect(lookup.findRegisteredChannelPluginEntry).toHaveBeenCalledWith("tg");
  });

  it("returns null when no plugin matches", () => {
    lookup.findRegisteredChannelPluginEntry.mockReturnValue(undefined);
    expect(normalizeAnyChannelId("nope")).toBeNull();
  });
});
