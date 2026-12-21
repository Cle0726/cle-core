import { describe, expect, it, vi } from "vitest";
import type { CommunityPluginsService } from "./community-plugins.js";
import { createCommunityPluginsHandlers } from "./community-plugins.js";

const record = {
  id: "dsh-secure-audit",
  packageName: "dsh-secure-audit",
  version: "1.0.0",
  license: "MIT",
  description: "scan text for risky instructions",
  sourceSpec: "https://github.com/PensiveFei/dsh-secure-audit",
  source: {
    kind: "github" as const,
    repo: "PensiveFei/dsh-secure-audit",
    commit: "deadbeef",
    url: "https://github.com/PensiveFei/dsh-secure-audit/tree/deadbeef",
  },
  installedAt: new Date(0).toISOString(),
  dshPin: { tag: "dsh-v0.2.2-rc.5", commit: "9c2670d3bce5275e0d1610272958121af87787bb" },
  entry: "index.js",
  files: [],
  acceptedPermissions: ["network" as const],
  enabled: true,
  allowAgents: [],
  config: {},
  tools: [{ name: "security_scan_text", description: "scan" }],
};

const preview = {
  token: "abc123",
  id: "dsh-secure-audit",
  sourceSpec: record.sourceSpec,
  source: record.source,
  inspection: {
    packageName: record.packageName,
    version: record.version,
    description: record.description,
    license: record.license,
    entry: record.entry,
    files: [],
    totalBytes: 0,
    requiredServices: ["tools"],
    optionalServices: [],
    hostEvents: [],
    hasClientPart: false,
    permissions: { credentials: [], filesystem: [], network: [], exec: [] },
    tools: [{ name: "security_scan_text" }],
    supported: true,
    refusals: [],
    notes: [],
  },
  requiredPermissions: [],
  alreadyInstalled: false,
  expiresAt: new Date(0).toISOString(),
};

function buildService(overrides: Partial<CommunityPluginsService["manager"]> = {}) {
  const manager = {
    preview: vi.fn(async () => preview),
    cancel: vi.fn(async () => true),
    confirm: vi.fn(async () => record),
    list: vi.fn(async () => [record]),
    setEnabled: vi.fn(async () => record),
    remove: vi.fn(async () => true),
    setAgentAccess: vi.fn(async () => record),
    searchMarket: vi.fn(async () => ({
      results: [
        {
          sourceSpec: record.sourceSpec,
          owner: "PensiveFei",
          repo: "dsh-secure-audit",
          name: record.packageName,
          stars: 86,
          compatible: true,
        },
      ],
    })),
    ...overrides,
  };
  const host = {
    ensureLoaded: vi.fn(async () => ({ loaded: [record.id], failed: [] })),
    reload: vi.fn(async () => ({ loaded: [record.id], failed: [] })),
  };
  return { manager, host } as unknown as CommunityPluginsService;
}

async function call(
  handlers: ReturnType<typeof createCommunityPluginsHandlers>,
  method: keyof ReturnType<typeof createCommunityPluginsHandlers>,
  params: Record<string, unknown>,
  context: Record<string, unknown> = {
    getRuntimeConfig: () => ({ communityPlugins: { enabled: true, allow: null, deny: null } }),
  },
) {
  const respond = vi.fn();
  await handlers[method]?.({ params, respond, context } as never);
  return respond.mock.calls[0];
}

describe("communityPlugins gateway methods", () => {
  it("status reports config gates and installed count", async () => {
    const service = buildService();
    const handlers = createCommunityPluginsHandlers(service);
    const context = {
      getRuntimeConfig: () => ({
        communityPlugins: { enabled: true, allow: null, deny: ["dsh-purge"] },
      }),
    };
    expect(await call(handlers, "communityPlugins.status", {}, context)).toEqual([
      true,
      { enabled: true, allow: null, deny: ["dsh-purge"], installedCount: 1 },
      undefined,
    ]);
  });

  it("status defaults to disabled with no restrictions when config is unset", async () => {
    const service = buildService();
    const handlers = createCommunityPluginsHandlers(service);
    const context = { getRuntimeConfig: () => ({}) };
    expect(await call(handlers, "communityPlugins.status", {}, context)).toEqual([
      true,
      { enabled: false, allow: null, deny: null, installedCount: 1 },
      undefined,
    ]);
  });

  it("market.search routes params straight to the manager and returns its result", async () => {
    const service = buildService();
    const handlers = createCommunityPluginsHandlers(service);
    const response = await call(handlers, "communityPlugins.market.search", {
      query: "secure",
      limit: 5,
    });
    expect(response[0]).toBe(true);
    expect(response[1]).toMatchObject({
      results: [expect.objectContaining({ repo: "dsh-secure-audit", compatible: true })],
    });
    expect(service.manager.searchMarket).toHaveBeenCalledWith({ query: "secure", limit: 5 });
  });

  it("market.search rejects invalid params (bad limit) without calling the manager", async () => {
    const service = buildService();
    const handlers = createCommunityPluginsHandlers(service);
    const response = await call(handlers, "communityPlugins.market.search", { limit: 0 });
    expect(response[0]).toBe(false);
    expect(response[2]?.code).toBe("INVALID_REQUEST");
    expect(service.manager.searchMarket).not.toHaveBeenCalled();
  });

  it("market.search surfaces a manager domain error as INVALID_REQUEST", async () => {
    const service = buildService({
      searchMarket: vi.fn(async () => {
        throw new Error("boom");
      }),
    });
    const handlers = createCommunityPluginsHandlers(service);
    const response = await call(handlers, "communityPlugins.market.search", {});
    expect(response[0]).toBe(false);
    expect(response[2]?.code).toBe("UNAVAILABLE");
  });

  it("previews a plugin and shapes the install preview response", async () => {
    const service = buildService();
    const handlers = createCommunityPluginsHandlers(service);
    const response = await call(handlers, "communityPlugins.preview", {
      sourceSpec: "https://github.com/PensiveFei/dsh-secure-audit",
    });
    expect(response[0]).toBe(true);
    expect(response[1]).toMatchObject({ token: "abc123", id: "dsh-secure-audit", supported: true });
    expect(service.manager.preview).toHaveBeenCalledWith(
      "https://github.com/PensiveFei/dsh-secure-audit",
    );
  });

  it("rejects a malformed sourceSpec without calling the manager", async () => {
    const service = buildService();
    const handlers = createCommunityPluginsHandlers(service);
    const response = await call(handlers, "communityPlugins.preview", { sourceSpec: "not a url" });
    expect(response[0]).toBe(false);
    expect(response[2]?.code).toBe("INVALID_REQUEST");
    expect(service.manager.preview).not.toHaveBeenCalled();
  });

  it("refuses to preview (start a new install) while communityPlugins.enabled is false", async () => {
    const service = buildService();
    const handlers = createCommunityPluginsHandlers(service);
    const context = { getRuntimeConfig: () => ({ communityPlugins: { enabled: false } }) };
    const response = await call(
      handlers,
      "communityPlugins.preview",
      { sourceSpec: "https://github.com/PensiveFei/dsh-secure-audit" },
      context,
    );
    expect(response[0]).toBe(false);
    expect(response[2]?.code).toBe("INVALID_REQUEST");
    expect(service.manager.preview).not.toHaveBeenCalled();
  });

  it("refuses to preview when communityPlugins.enabled is unset (defaults to disabled)", async () => {
    const service = buildService();
    const handlers = createCommunityPluginsHandlers(service);
    const context = { getRuntimeConfig: () => ({}) };
    const response = await call(
      handlers,
      "communityPlugins.preview",
      { sourceSpec: "https://github.com/PensiveFei/dsh-secure-audit" },
      context,
    );
    expect(response[0]).toBe(false);
    expect(response[2]?.code).toBe("INVALID_REQUEST");
    expect(service.manager.preview).not.toHaveBeenCalled();
  });

  it("confirms an install and returns the installed-plugin record", async () => {
    const service = buildService();
    const handlers = createCommunityPluginsHandlers(service);
    const response = await call(handlers, "communityPlugins.confirm", {
      token: "abc123",
      acceptedPermissions: ["network"],
    });
    expect(response[0]).toBe(true);
    expect(response[1]).toMatchObject({ id: "dsh-secure-audit", enabled: true });
    expect(service.manager.confirm).toHaveBeenCalledWith("abc123", {
      acceptedPermissions: ["network"],
    });
  });

  it("confirm checks permission kinds before calling the manager", async () => {
    const service = buildService();
    const handlers = createCommunityPluginsHandlers(service);
    const rejected = await call(handlers, "communityPlugins.confirm", {
      token: "abc123",
      acceptedPermissions: ["bogus_perm"],
    });
    expect(rejected[0]).toBe(false);
    expect(rejected[2]?.code).toBe("INVALID_REQUEST");
    expect(service.manager.confirm).not.toHaveBeenCalled();

    const accepted = await call(handlers, "communityPlugins.confirm", {
      token: "abc123",
      acceptedPermissions: ["filesystem", "network"],
    });
    expect(accepted[0]).toBe(true);
    expect(service.manager.confirm).toHaveBeenCalledWith("abc123", {
      acceptedPermissions: ["filesystem", "network"],
    });
  });

  it("surfaces a manager domain error as INVALID_REQUEST", async () => {
    const service = buildService({
      confirm: vi.fn(async () => {
        throw new (await import("../../../packages/dsh-compat/src/index.js")).CommunityPluginError(
          "token expired",
        );
      }),
    });
    const handlers = createCommunityPluginsHandlers(service);
    const response = await call(handlers, "communityPlugins.confirm", {
      token: "expired",
      acceptedPermissions: [],
    });
    expect(response[0]).toBe(false);
    expect(response[2]).toEqual({ code: "INVALID_REQUEST", message: "token expired" });
  });

  it("cancel reports false (not an error) for an already-gone token", async () => {
    const service = buildService({ cancel: vi.fn(async () => false) });
    const handlers = createCommunityPluginsHandlers(service);
    expect(await call(handlers, "communityPlugins.cancel", { token: "gone" })).toEqual([
      true,
      { cancelled: false },
      undefined,
    ]);
  });

  it("list merges registry records with host load status", async () => {
    const failing = { ...record, id: "dsh-purge", enabled: true };
    const service = buildService({ list: vi.fn(async () => [record, failing]) });
    (service.host.ensureLoaded as ReturnType<typeof vi.fn>).mockResolvedValue({
      loaded: [record.id],
      failed: [{ id: "dsh-purge", reason: "needs systemPrompt" }],
    });
    const handlers = createCommunityPluginsHandlers(service);
    const response = await call(handlers, "communityPlugins.list", {});
    expect(response[0]).toBe(true);
    expect(response[1].plugins).toEqual([
      expect.objectContaining({ id: "dsh-secure-audit", status: "ready" }),
      expect.objectContaining({
        id: "dsh-purge",
        status: "error",
        statusReason: "needs systemPrompt",
      }),
    ]);
  });

  it("list marks a disabled plugin as disabled regardless of load status", async () => {
    const disabled = { ...record, enabled: false };
    const service = buildService({ list: vi.fn(async () => [disabled]) });
    const handlers = createCommunityPluginsHandlers(service);
    const response = await call(handlers, "communityPlugins.list", {});
    expect(response[1].plugins).toEqual([expect.objectContaining({ status: "disabled" })]);
  });

  it("setEnabled, remove and setAgentAccess route through to the manager", async () => {
    const service = buildService();
    const handlers = createCommunityPluginsHandlers(service);

    expect(
      await call(handlers, "communityPlugins.setEnabled", { id: record.id, enabled: false }),
    ).toEqual([true, { id: record.id, enabled: false }, undefined]);
    expect(service.manager.setEnabled).toHaveBeenCalledWith(record.id, false);

    expect(await call(handlers, "communityPlugins.remove", { id: record.id })).toEqual([
      true,
      { removed: true },
      undefined,
    ]);
    expect(service.manager.remove).toHaveBeenCalledWith(record.id);

    expect(
      await call(handlers, "communityPlugins.setAgentAccess", {
        id: record.id,
        agentId: "metre",
        allowed: true,
      }),
    ).toEqual([true, { id: record.id, agentId: "metre", allowed: true }, undefined]);
    expect(service.manager.setAgentAccess).toHaveBeenCalledWith(record.id, "metre", true);
  });

  it("rejects invalid parameters without calling the manager", async () => {
    const service = buildService();
    const handlers = createCommunityPluginsHandlers(service);
    const response = await call(handlers, "communityPlugins.setEnabled", { id: "x" });
    expect(response[0]).toBe(false);
    expect(service.manager.setEnabled).not.toHaveBeenCalled();
  });
});

describe("communityPlugins host refresh", () => {
  it.each([
    ["communityPlugins.confirm", { token: "abc123", acceptedPermissions: [] }, "confirm"],
    ["communityPlugins.setEnabled", { id: record.id, enabled: false }, "setEnabled"],
    ["communityPlugins.remove", { id: record.id }, "remove"],
    [
      "communityPlugins.setAgentAccess",
      { id: record.id, agentId: "metre", allowed: true },
      "setAgentAccess",
    ],
  ] as const)("awaits reload after successful %s", async (method, params, mutate) => {
    const service = buildService();
    const result = await call(createCommunityPluginsHandlers(service), method, params);
    expect(result[0]).toBe(true);
    expect(service.host.reload).toHaveBeenCalledTimes(1);
    expect(service.manager[mutate]).toHaveBeenCalledBefore(vi.mocked(service.host.reload));
  });

  it("does not load plugins when listing installed records while disabled", async () => {
    const service = buildService();
    const result = await call(
      createCommunityPluginsHandlers(service),
      "communityPlugins.list",
      {},
      { getRuntimeConfig: () => ({ communityPlugins: { enabled: false } }) },
    );
    expect(result[0]).toBe(true);
    expect(service.manager.list).toHaveBeenCalledTimes(1);
    expect(service.host.ensureLoaded).not.toHaveBeenCalled();
  });
});
