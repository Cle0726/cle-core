// Tests CommunityPluginHost loading, filtering, dispatch and disposal with a faked manager/runtime.
import { beforeEach, describe, expect, it, vi } from "vitest";

const loadPluginMock = vi.hoisted(() => vi.fn());
vi.mock("./runtime.js", () => ({ loadPlugin: loadPluginMock }));

import { CommunityPluginHost } from "./host.js";

type FakeTool = {
  name: string;
  description: string;
  parameters?: Record<string, unknown>;
  call: ReturnType<typeof vi.fn>;
};

function fakePlugin(tools: FakeTool[]) {
  return { listTools: () => tools, dispose: vi.fn(async () => undefined) };
}

function fakeTool(name: string, extra: Partial<FakeTool> = {}): FakeTool {
  return {
    name,
    description: `${name} desc`,
    call: vi.fn(async () => ({ ok: true, text: `${name} ran` })),
    ...extra,
  };
}

function record(id: string, extra: Record<string, unknown> = {}) {
  return { id, enabled: true, allowAgents: [], config: {}, tools: [], ...extra };
}

function fakeManager(records: ReturnType<typeof record>[], changed: Record<string, string[]> = {}) {
  return {
    list: vi.fn(async () => records),
    verifyIntegrity: vi.fn(async (r: { id: string }) => changed[r.id] ?? []),
    pluginDir: (id: string) => `/plugins/${id}`,
    dataDir: (id: string) => `/data/${id}`,
    credentialStore: (id: string) => ({ id }),
    recordTools: vi.fn(async () => undefined),
  };
}

const logger = () => ({ info: vi.fn(), warn: vi.fn() });

beforeEach(() => {
  loadPluginMock.mockReset();
});

describe("CommunityPluginHost loading", () => {
  it("loads enabled plugins, records their tools and reports them", async () => {
    const manager = fakeManager([record("a"), record("off", { enabled: false })]);
    loadPluginMock.mockResolvedValue(fakePlugin([fakeTool("t1")]));
    const log = logger();
    const host = new CommunityPluginHost(manager as never, log);
    const report = await host.ensureLoaded();
    expect(report).toEqual({ loaded: ["a"], failed: [] });
    expect(loadPluginMock).toHaveBeenCalledTimes(1);
    expect(loadPluginMock.mock.calls[0]?.[0]).toMatchObject({
      id: "a",
      dir: "/plugins/a",
      dataDir: "/data/a",
    });
    expect(manager.recordTools).toHaveBeenCalledWith("a", [{ name: "t1", description: "t1 desc" }]);
    expect(log.info).toHaveBeenCalledWith("community plugin a: 1 tool(s) ready");
  });

  it("shares one load between concurrent ensureLoaded calls", async () => {
    const manager = fakeManager([record("a")]);
    loadPluginMock.mockResolvedValue(fakePlugin([]));
    const host = new CommunityPluginHost(manager as never);
    await Promise.all([host.ensureLoaded(), host.ensureLoaded()]);
    expect(manager.list).toHaveBeenCalledTimes(1);
  });

  it("disables plugins whose files changed and does not load them", async () => {
    const manager = fakeManager([record("a")], { a: ["x.js", "y.js", "z.js", "w.js"] });
    const log = logger();
    const host = new CommunityPluginHost(manager as never, log);
    const report = await host.ensureLoaded();
    expect(loadPluginMock).not.toHaveBeenCalled();
    expect(report.loaded).toEqual([]);
    expect(report.failed[0]?.id).toBe("a");
    expect(report.failed[0]?.reason).toContain("x.js、y.js、z.js");
    expect(report.failed[0]?.reason).not.toContain("w.js");
    expect(log.warn).toHaveBeenCalled();
  });

  it("reports load failures without stopping other plugins", async () => {
    const manager = fakeManager([record("bad"), record("good")]);
    loadPluginMock.mockRejectedValueOnce(new Error("boom")).mockResolvedValueOnce(fakePlugin([]));
    const host = new CommunityPluginHost(manager as never);
    const report = await host.ensureLoaded();
    expect(report.failed).toEqual([{ id: "bad", reason: "boom" }]);
    expect(report.loaded).toEqual(["good"]);
  });

  it("stringifies non-Error load failures and ignores recordTools errors", async () => {
    const manager = fakeManager([record("bad"), record("ok")]);
    manager.recordTools.mockRejectedValue(new Error("disk"));
    loadPluginMock
      .mockRejectedValueOnce("plain")
      .mockResolvedValueOnce(fakePlugin([fakeTool("t")]));
    const host = new CommunityPluginHost(manager as never);
    const report = await host.ensureLoaded();
    expect(report.failed).toEqual([{ id: "bad", reason: "plain" }]);
    expect(report.loaded).toEqual(["ok"]);
  });
});

describe("CommunityPluginHost listing", () => {
  it("lists loaded tools with ids and optional parameters", async () => {
    const manager = fakeManager([record("a")]);
    loadPluginMock.mockResolvedValue(
      fakePlugin([fakeTool("t1", { parameters: { type: "object" } }), fakeTool("t2")]),
    );
    const host = new CommunityPluginHost(manager as never);
    await host.ensureLoaded();
    const tools = host.listTools("coder");
    expect(tools).toEqual([
      {
        id: "a/t1",
        pluginId: "a",
        name: "t1",
        description: "t1 desc",
        parameters: { type: "object" },
      },
      { id: "a/t2", pluginId: "a", name: "t2", description: "t2 desc" },
    ]);
  });

  it("uses cached record tools before loading finishes", () => {
    const manager = fakeManager([]);
    const host = new CommunityPluginHost(manager as never);
    expect(host.listTools("coder")).toEqual([]);
    expect(host.hasPluginsFor("coder")).toBe(false);
  });

  it("hides plugins from default-denied agents unless opted in", async () => {
    const manager = fakeManager([record("a"), record("b", { allowAgents: ["metre"] })]);
    loadPluginMock.mockResolvedValue(fakePlugin([fakeTool("t")]));
    const host = new CommunityPluginHost(manager as never);
    await host.ensureLoaded();
    expect(host.listTools("metre").map((t) => t.id)).toEqual(["b/t"]);
    expect(host.listTools("coder").map((t) => t.id)).toEqual(["a/t", "b/t"]);
    expect(host.hasPluginsFor("unrestricted")).toBe(false);
    expect(host.hasPluginsFor("metre")).toBe(true);
  });
});

describe("CommunityPluginHost.call", () => {
  async function loadedHost() {
    const tool = fakeTool("t");
    const manager = fakeManager([record("a", { allowAgents: ["metre"] })]);
    const plugin = fakePlugin([tool]);
    loadPluginMock.mockResolvedValue(plugin);
    const host = new CommunityPluginHost(manager as never);
    return { host, tool, plugin };
  }

  it("dispatches to the tool with signal and workspaceDir only when given", async () => {
    const { host, tool } = await loadedHost();
    const signal = new AbortController().signal;
    await expect(host.call("a/t", { x: 1 }, { signal, workspaceDir: "/w" })).resolves.toEqual({
      ok: true,
      text: "t ran",
    });
    expect(tool.call).toHaveBeenLastCalledWith({ x: 1 }, { signal, workspaceDir: "/w" });
    await host.call("a/t", {});
    expect(tool.call).toHaveBeenLastCalledWith({}, {});
  });

  it("returns UNKNOWN_TOOL for missing plugin, missing tool and bare names", async () => {
    const { host } = await loadedHost();
    expect(await host.call("zzz/t", {})).toMatchObject({ ok: false, code: "UNKNOWN_TOOL" });
    expect(await host.call("t", {})).toMatchObject({ ok: false, code: "UNKNOWN_TOOL" });
    const missing = await host.call("a/nope", {});
    expect(missing).toMatchObject({ ok: false, code: "UNKNOWN_TOOL" });
    expect((missing as { text: string }).text).toContain("没有可用的工具 nope");
  });

  it("refuses agents that are not allowed for the plugin", async () => {
    const { host, tool } = await loadedHost();
    expect(await host.call("a/t", {}, { agentId: "unrestricted" })).toMatchObject({
      ok: false,
      code: "UNKNOWN_TOOL",
    });
    expect(tool.call).not.toHaveBeenCalled();
    await host.call("a/t", {}, { agentId: "metre" });
    expect(tool.call).toHaveBeenCalledTimes(1);
  });
});

describe("CommunityPluginHost lifecycle", () => {
  it("dispose disposes plugins, swallows dispose errors and allows a fresh load", async () => {
    const manager = fakeManager([record("a")]);
    const plugin = fakePlugin([fakeTool("t")]);
    plugin.dispose.mockRejectedValueOnce(new Error("x"));
    loadPluginMock.mockResolvedValue(plugin);
    const host = new CommunityPluginHost(manager as never);
    await host.ensureLoaded();
    await expect(host.dispose()).resolves.toBeUndefined();
    expect(plugin.dispose).toHaveBeenCalledTimes(1);
    await host.ensureLoaded();
    expect(manager.list).toHaveBeenCalledTimes(2);
  });

  it("reload disposes the old plugins and loads again", async () => {
    const manager = fakeManager([record("a")]);
    const plugin = fakePlugin([]);
    loadPluginMock.mockResolvedValue(plugin);
    const host = new CommunityPluginHost(manager as never);
    await host.ensureLoaded();
    const report = await host.reload();
    expect(plugin.dispose).toHaveBeenCalledTimes(1);
    expect(report.loaded).toEqual(["a"]);
    expect(loadPluginMock).toHaveBeenCalledTimes(2);
  });
});

describe("community plugin load admission", () => {
  it("filters by id before evaluating plugin code and re-evaluates live policy", async () => {
    const manager = fakeManager([record("alpha"), record("beta"), record("gamma")]);
    loadPluginMock.mockImplementation(async ({ id }: { id: string }) => fakePlugin([fakeTool(id)]));
    const policy = { enabled: false, allow: ["alpha", "beta"], deny: ["beta"] };
    const host = new CommunityPluginHost(manager as never, logger(), () => policy);
    expect(await host.ensureLoaded()).toEqual({ loaded: [], failed: [] });
    expect(loadPluginMock).not.toHaveBeenCalled();
    policy.enabled = true;
    expect((await host.ensureLoaded()).loaded).toEqual(["alpha"]);
    expect(loadPluginMock.mock.calls.map((call) => call[0].id)).toEqual(["alpha"]);
    policy.deny = ["alpha"];
    expect(host.listTools("main")).toEqual([]);
    expect((await host.call("alpha/alpha", {}, { agentId: "main" })).ok).toBe(false);
    expect((await host.ensureLoaded()).loaded).toEqual(["beta"]);
    expect(loadPluginMock.mock.calls.map((call) => call[0].id)).toEqual(["alpha", "beta"]);
  });
});
