// Channel inbound root tests cover contract-api loading, caching, and fallbacks.
import { beforeEach, describe, expect, it, vi } from "vitest";

const loadMock = vi.hoisted(() => vi.fn());
vi.mock("../plugins/public-surface-loader.js", () => ({
  loadBundledPluginPublicArtifactModuleSync: loadMock,
}));

type Mod = typeof import("./channel-inbound-roots.js");
let mod: Mod;
const cfg = {} as never;

beforeEach(async () => {
  loadMock.mockReset();
  vi.resetModules();
  mod = await import("./channel-inbound-roots.js");
});

describe("resolveChannelInboundAttachmentRootsForChannel", () => {
  it("returns undefined for missing or blank channel ids without loading", () => {
    expect(mod.resolveChannelInboundAttachmentRootsForChannel({ cfg })).toBeUndefined();
    expect(
      mod.resolveChannelInboundAttachmentRootsForChannel({ cfg, channelId: "  " }),
    ).toBeUndefined();
    expect(loadMock).not.toHaveBeenCalled();
  });

  it("calls the resolver with lowercased channel and account id", () => {
    const resolve = vi.fn(() => ["/roots/a"]);
    loadMock.mockReturnValue({ resolveInboundAttachmentRoots: resolve });
    const roots = mod.resolveChannelInboundAttachmentRootsForChannel({
      cfg,
      channelId: "Slack",
      accountId: "acct",
    });
    expect(roots).toEqual(["/roots/a"]);
    expect(loadMock).toHaveBeenCalledWith({
      dirName: "slack",
      artifactBasename: "media-contract-api.js",
    });
    expect(resolve).toHaveBeenCalledWith({ cfg, accountId: "acct" });
  });

  it("passes undefined accountId when null", () => {
    const resolve = vi.fn(() => undefined);
    loadMock.mockReturnValue({ resolveInboundAttachmentRoots: resolve });
    mod.resolveChannelInboundAttachmentRootsForChannel({ cfg, channelId: "x", accountId: null });
    expect(resolve).toHaveBeenCalledWith({ cfg, accountId: undefined });
  });

  it("caches the loaded api per channel", () => {
    loadMock.mockReturnValue({ resolveInboundAttachmentRoots: () => ["/r"] });
    mod.resolveChannelInboundAttachmentRootsForChannel({ cfg, channelId: "a" });
    mod.resolveChannelInboundAttachmentRootsForChannel({ cfg, channelId: "a" });
    expect(loadMock).toHaveBeenCalledTimes(1);
  });

  it("returns undefined when the api lacks the resolver", () => {
    loadMock.mockReturnValue({});
    expect(
      mod.resolveChannelInboundAttachmentRootsForChannel({ cfg, channelId: "a" }),
    ).toBeUndefined();
  });

  it("treats unresolved bundled surfaces as absent and caches the miss", () => {
    loadMock.mockImplementation(() => {
      throw new Error("Unable to resolve bundled plugin public surface foo");
    });
    expect(
      mod.resolveChannelInboundAttachmentRootsForChannel({ cfg, channelId: "foo" }),
    ).toBeUndefined();
    expect(
      mod.resolveChannelInboundAttachmentRootsForChannel({ cfg, channelId: "foo" }),
    ).toBeUndefined();
    expect(loadMock).toHaveBeenCalledTimes(1);
  });

  it("rethrows unexpected load errors", () => {
    loadMock.mockImplementation(() => {
      throw new Error("kaboom");
    });
    expect(() =>
      mod.resolveChannelInboundAttachmentRootsForChannel({ cfg, channelId: "bar" }),
    ).toThrow("kaboom");
  });
});

describe("context-based resolvers", () => {
  it("prefers Surface over Provider for local roots", () => {
    const resolve = vi.fn(() => ["/s"]);
    loadMock.mockReturnValue({ resolveInboundAttachmentRoots: resolve });
    const roots = mod.resolveChannelInboundAttachmentRoots({
      cfg,
      ctx: { Surface: "Discord", Provider: "other", AccountId: "a1" } as never,
    });
    expect(roots).toEqual(["/s"]);
    expect(loadMock).toHaveBeenCalledWith(expect.objectContaining({ dirName: "discord" }));
    expect(resolve).toHaveBeenCalledWith({ cfg, accountId: "a1" });
  });

  it("falls back to Provider and resolves remote roots", () => {
    const resolve = vi.fn(() => ["/remote"]);
    loadMock.mockReturnValue({ resolveRemoteInboundAttachmentRoots: resolve });
    const roots = mod.resolveChannelRemoteInboundAttachmentRoots({
      cfg,
      ctx: { Provider: "imessage" } as never,
    });
    expect(roots).toEqual(["/remote"]);
    expect(loadMock).toHaveBeenCalledWith(expect.objectContaining({ dirName: "imessage" }));
  });

  it("returns undefined when the remote resolver is missing", () => {
    loadMock.mockReturnValue({ resolveInboundAttachmentRoots: () => ["/l"] });
    expect(
      mod.resolveChannelRemoteInboundAttachmentRoots({ cfg, ctx: { Surface: "x" } as never }),
    ).toBeUndefined();
  });
});
