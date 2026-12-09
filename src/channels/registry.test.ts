// Registry facade tests cover id normalization, plugin id listing, and setup copy formatting.
import { beforeEach, describe, expect, it, vi } from "vitest";

const lookup = vi.hoisted(() => ({
  findRegisteredChannelPluginEntry: vi.fn(),
  findRegisteredChannelPluginEntryById: vi.fn(),
  listRegisteredChannelPluginEntries: vi.fn(),
}));
vi.mock("./registry-lookup.js", () => lookup);

import {
  formatChannelPrimerLine,
  formatChannelSelectionLine,
  getRegisteredChannelPluginMeta,
  listRegisteredChannelPluginIds,
  normalizeAnyChannelId,
  normalizeChannelId,
} from "./registry.js";

function meta(overrides: Record<string, unknown> = {}) {
  return {
    id: "demo",
    label: "Demo",
    blurb: "demo blurb",
    docsPath: "/channels/demo",
    ...overrides,
  } as never;
}

describe("registry facade", () => {
  beforeEach(() => {
    lookup.findRegisteredChannelPluginEntry.mockReset();
    lookup.findRegisteredChannelPluginEntryById.mockReset();
    lookup.listRegisteredChannelPluginEntries.mockReset();
  });

  it("normalizeChannelId returns null for empty input", () => {
    expect(normalizeChannelId(undefined)).toBeNull();
    expect(normalizeChannelId(null)).toBeNull();
    expect(normalizeChannelId("")).toBeNull();
  });

  it("normalizeAnyChannelId returns null for blank input without lookup", () => {
    expect(normalizeAnyChannelId("  ")).toBeNull();
    expect(normalizeAnyChannelId(undefined)).toBeNull();
    expect(lookup.findRegisteredChannelPluginEntry).not.toHaveBeenCalled();
  });

  it("normalizeAnyChannelId lowercases and trims before lookup", () => {
    lookup.findRegisteredChannelPluginEntry.mockReturnValue({ plugin: { id: "demo" } });
    expect(normalizeAnyChannelId("  DeMo ")).toBe("demo");
    expect(lookup.findRegisteredChannelPluginEntry).toHaveBeenCalledWith("demo");
  });

  it("normalizeAnyChannelId returns null when nothing is registered", () => {
    lookup.findRegisteredChannelPluginEntry.mockReturnValue(undefined);
    expect(normalizeAnyChannelId("nope")).toBeNull();
  });

  it("listRegisteredChannelPluginIds drops blank ids and trims", () => {
    lookup.listRegisteredChannelPluginEntries.mockReturnValue([
      { plugin: { id: " a " } },
      { plugin: { id: "" } },
      { plugin: { id: "   " } },
      { plugin: { id: "b" } },
    ]);
    expect(listRegisteredChannelPluginIds()).toEqual(["a", "b"]);
  });

  it("getRegisteredChannelPluginMeta returns plugin meta or null", () => {
    const pluginMeta = { aliases: ["d"], markdownCapable: true };
    lookup.findRegisteredChannelPluginEntryById.mockReturnValueOnce({
      plugin: { meta: pluginMeta },
    });
    expect(getRegisteredChannelPluginMeta("demo")).toBe(pluginMeta);
    lookup.findRegisteredChannelPluginEntryById.mockReturnValueOnce(undefined);
    expect(getRegisteredChannelPluginMeta("missing")).toBeNull();
  });

  it("formatChannelPrimerLine joins label and blurb", () => {
    expect(formatChannelPrimerLine(meta())).toBe("Demo: demo blurb");
  });

  describe("formatChannelSelectionLine", () => {
    const docsLink = (path: string, label?: string) => (label ? `${path}|${label}` : path);

    it("uses default docs prefix and id as label", () => {
      expect(formatChannelSelectionLine(meta(), docsLink)).toBe(
        "Demo — demo blurb Docs: /channels/demo|demo",
      );
    });

    it("honors docsLabel, custom prefix, and extras", () => {
      const line = formatChannelSelectionLine(
        meta({
          docsLabel: "Guide",
          selectionDocsPrefix: "See",
          selectionExtras: ["x", "", "y"],
        }),
        docsLink,
      );
      expect(line).toBe("Demo — demo blurb See /channels/demo|Guide x y");
    });

    it("omits label when selectionDocsOmitLabel is set", () => {
      expect(formatChannelSelectionLine(meta({ selectionDocsOmitLabel: true }), docsLink)).toBe(
        "Demo — demo blurb Docs: /channels/demo",
      );
    });

    it("drops the prefix when it is an empty string", () => {
      expect(formatChannelSelectionLine(meta({ selectionDocsPrefix: "" }), docsLink)).toBe(
        "Demo — demo blurb /channels/demo|demo",
      );
    });
  });
});
