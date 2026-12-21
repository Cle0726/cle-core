import { describe, expect, it, vi } from "vitest";
import type { ToolSummary } from "../../packages/dsh-compat/src/host.js";
import { createCommunityPluginTools } from "./community-plugin-tools.js";

const tool = (
  pluginId: string,
  name: string,
  parameters?: Record<string, unknown>,
): ToolSummary => ({
  id: `${pluginId}/${name}`,
  pluginId,
  name,
  description: "",
  parameters,
});
function fakeHost() {
  const optIn = new Set<string>();
  return {
    optIn,
    ensureLoaded: vi.fn(async () => ({ loaded: ["alpha"], failed: [] })),
    listTools: vi.fn((agentId?: string) =>
      agentId && ["metre", "unrestricted"].includes(agentId) && !optIn.has(agentId)
        ? []
        : [
            tool("alpha", "find", { type: "object", properties: { query: { type: "string" } } }),
            tool("beta", "list"),
            tool("gamma", "invalid", { type: "array" }),
          ],
    ),
    call: vi.fn(async (_id: string, _args: unknown, _context: unknown) => ({
      ok: true as const,
      text: "合成结果",
      value: null,
    })),
  };
}

describe("community-plugin agent tools", () => {
  it("does not access the host when community tools are off", async () => {
    const host = fakeHost();
    for (const cfg of [undefined, {}, { communityPlugins: { enabled: false } }]) {
      expect(
        await createCommunityPluginTools({ cfg, host, agentId: "main", workspaceDir: "/fixture" }),
      ).toEqual([]);
    }
    expect(host.ensureLoaded).not.toHaveBeenCalled();
    expect(host.listTools).not.toHaveBeenCalled();
  });

  it("applies deny over allow, refuses malformed schemas and reserves names", async () => {
    const host = fakeHost();
    const common = { host, agentId: "main", workspaceDir: "/fixture" };
    const names = (
      await createCommunityPluginTools({ ...common, cfg: { communityPlugins: { enabled: true } } })
    ).map((t) => t.name);
    expect(names).toHaveLength(2);
    const tools = await createCommunityPluginTools({
      ...common,
      cfg: { communityPlugins: { enabled: true, allow: ["alpha", "beta"], deny: ["beta"] } },
      reservedToolNames: [names[0].toUpperCase(), "read"],
    });
    expect(tools).toHaveLength(1);
    expect(tools[0].name.toLowerCase()).not.toBe(names[0].toLowerCase());
    expect(tools[0].name).toMatch(/^[A-Za-z][A-Za-z0-9_-]{0,63}$/);
    expect(tools[0].parameters).toMatchObject({
      type: "object",
      properties: { query: { type: "string" } },
    });
  });

  it.each(["metre", "unrestricted"])(
    "passes real agent id and requires host opt-in for %s",
    async (agentId) => {
      const host = fakeHost();
      const cfg = { communityPlugins: { enabled: true, allow: ["alpha"] } };
      const params = { cfg, host, agentId, workspaceDir: "/fixture" };
      expect(await createCommunityPluginTools(params)).toEqual([]);
      expect(host.call).not.toHaveBeenCalled();
      host.optIn.add(agentId);
      const [found] = await createCommunityPluginTools(params);
      const signal = new AbortController().signal;
      expect((await found.execute("fixture", { query: "one" }, signal)).content).toEqual([
        { type: "text", text: "合成结果" },
      ]);
      expect(host.listTools).toHaveBeenCalledWith(agentId);
      expect(host.call).toHaveBeenCalledWith(
        "alpha/find",
        { query: "one" },
        { agentId, workspaceDir: "/fixture", signal },
      );
    },
  );

  it("returns safe Chinese errors without leaking raw plugin failure detail", async () => {
    const host = fakeHost();
    vi.mocked(host.call).mockRejectedValueOnce(new Error("fixture-private-path"));
    const [found] = await createCommunityPluginTools({
      cfg: { communityPlugins: { enabled: true, allow: ["alpha"] } },
      host,
      agentId: "main",
      workspaceDir: "/fixture",
    });
    expect(await found.execute("fixture", {})).toMatchObject({
      content: [{ type: "text", text: "社区插件工具执行失败。" }],
      details: { ok: false },
    });
  });
});
