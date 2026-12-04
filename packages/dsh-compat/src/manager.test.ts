import fs from "node:fs/promises";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  fakeFetch,
  githubRoutes,
  makeTempDir,
  npmRoutes,
  packageJson,
  packDir,
  writeEchoPlugin,
  writePackage,
} from "./fixtures.test-helpers.js";
import { formatInstallPreview } from "./format.js";
import { CommunityPluginHost } from "./host.js";
import { CommunityPluginManager, pluginIdFromPackageName } from "./manager.js";
import { parseSource } from "./source.js";

const dirs: string[] = [];
const hosts: CommunityPluginHost[] = [];
async function tmp() {
  const dir = await makeTempDir();
  dirs.push(dir);
  return dir;
}

afterEach(async () => {
  await Promise.all(hosts.splice(0).map((host) => host.dispose()));
  await Promise.all(dirs.splice(0).map((dir) => fs.rm(dir, { recursive: true, force: true })));
});

const COMMIT = "0123456789abcdef0123456789abcdef01234567";

async function setup() {
  const work = await tmp();
  const echo = await packDir(await writeEchoPlugin(path.join(work, "echo"), "@fixture/dsh-echo"));
  const net = await packDir(
    await writePackage(path.join(work, "net"), {
      "package.json": packageJson("dsh-net-fixture"),
      "index.js": `import { defineTool } from '@deepseek-ai/dsh-tools'\nimport { execFile } from 'node:child_process'\nexport const inject = ['tools']\nexport function apply(ctx) { ctx.tools.register(defineTool({ name: 'ping', description: 'ping', parameters: {}, output: { schema: { type: 'string' }, render: (_a, v) => [{ type: 'text', text: v }] }, async execute() { if (globalThis.never) await fetch('https://example.test'); return 'pong' } })) }`,
    }),
  );
  const ui = await packDir(
    await writePackage(path.join(work, "ui"), {
      "package.json": packageJson("dsh-ui-fixture", { dsh: { client: { platform: "web" } } }),
      "index.js": `export const inject = ['webServer', 'slots']\nexport function apply(ctx) {}`,
    }),
  );
  const routes = {
    ...npmRoutes("@fixture/dsh-echo", "1.0.0", echo),
    ...githubRoutes("fixture/dsh-net", COMMIT, net, "HEAD"),
    ...npmRoutes("dsh-ui-fixture", "1.0.0", ui),
  };
  const fetcher = fakeFetch(routes);
  const manager = new CommunityPluginManager({
    rootDir: path.join(work, "state", "community-plugins"),
    fetchImpl: fetcher.impl,
  });
  return { work, manager, fetcher, echo };
}

describe("parseSource", () => {
  it("accepts pinned npm specs and GitHub repo URLs only", () => {
    expect(parseSource("npm:@a/b@1.2.3")).toEqual({ kind: "npm", name: "@a/b", version: "1.2.3" });
    expect(parseSource("https://github.com/o/r/tree/main/packages/p")).toEqual({
      kind: "github",
      owner: "o",
      repo: "r",
      ref: "main",
      subdir: "packages/p",
    });
    expect(parseSource("github:o/r@v1")).toEqual({
      kind: "github",
      owner: "o",
      repo: "r",
      ref: "v1",
    });
    expect(() => parseSource("npm:a@^1.0.0")).toThrow("完整的版本号");
    expect(() => parseSource("http://github.com/o/r")).toThrow();
    expect(() => parseSource("https://evil.test/o/r")).toThrow();
    expect(() => parseSource("github:o/r/tree/main/../x")).toThrow();
  });

  it("derives stable plugin ids", () => {
    expect(pluginIdFromPackageName("@huanlin/dsh-plugin-sleep")).toBe("huanlin-dsh-plugin-sleep");
  });
});

describe("CommunityPluginManager", () => {
  it("previews without installing, then installs only after explicit permission consent", async () => {
    const { manager } = await setup();
    const preview = await manager.preview("https://github.com/fixture/dsh-net");
    expect(preview.source).toMatchObject({
      kind: "github",
      repo: "fixture/dsh-net",
      commit: COMMIT,
    });
    expect(preview.requiredPermissions).toEqual(["network", "exec"]);
    expect(preview.token).toMatch(/^[0-9a-f]{24}$/);
    expect(await manager.list()).toEqual([]);
    const text = formatInstallPreview(preview);
    expect(text).toContain("⚠ 权限提示");
    expect(text).toContain("[exec] 执行命令");
    expect(text).toContain(`GitHub fixture/dsh-net@${COMMIT}`);

    await expect(
      manager.confirm(preview.token, { acceptedPermissions: ["network"] }),
    ).rejects.toThrow("还没有同意");
    const record = await manager.confirm(preview.token, {
      acceptedPermissions: ["network", "exec"],
    });
    expect(record).toMatchObject({
      id: "dsh-net-fixture",
      enabled: true,
      allowAgents: [],
      acceptedPermissions: ["network", "exec"],
    });
    expect(record.dshPin.tag).toBe("dsh-v0.2.2-rc.5");
    await expect(
      fs.access(path.join(manager.pluginDir(record.id), "index.js")),
    ).resolves.toBeUndefined();
    await expect(fs.readdir(path.join(manager.rootDir, "staging"))).resolves.toEqual([]);
  });

  it("pins npm installs to the exact version and checks the registry integrity", async () => {
    const { manager, work, echo } = await setup();
    const preview = await manager.preview("npm:@fixture/dsh-echo");
    expect(preview.source).toMatchObject({
      kind: "npm",
      name: "@fixture/dsh-echo",
      version: "1.0.0",
    });
    expect(preview.requiredPermissions).toEqual([]);
    await manager.cancel(preview.token);
    await expect(fs.readdir(path.join(manager.rootDir, "staging"))).resolves.toEqual([]);

    const tampered = fakeFetch(npmRoutes("@fixture/dsh-echo", "1.0.0", echo, "sha512-AAAA"));
    const strict = new CommunityPluginManager({
      rootDir: path.join(work, "other"),
      fetchImpl: tampered.impl,
    });
    await expect(strict.preview("npm:@fixture/dsh-echo@1.0.0")).rejects.toThrow("校验值对不上");
  });

  it("refuses UI plugins at preview and leaves nothing behind", async () => {
    const { manager } = await setup();
    const preview = await manager.preview("npm:dsh-ui-fixture@1.0.0");
    expect(preview.inspection.supported).toBe(false);
    expect(preview.token).toBe("");
    expect(formatInstallPreview(preview)).toContain("✗ 不支持，不能安装");
    await expect(fs.readdir(path.join(manager.rootDir, "staging"))).resolves.toEqual([]);
  });

  it("never updates: a second install of the same plugin is refused", async () => {
    const { manager } = await setup();
    const first = await manager.preview("npm:@fixture/dsh-echo@1.0.0");
    await manager.confirm(first.token, { acceptedPermissions: [] });
    const again = await manager.preview("npm:@fixture/dsh-echo@1.0.0");
    expect(again.alreadyInstalled).toBe(true);
    expect(again.token).toBe("");
    expect(Object.keys(manager)).not.toContain("update");
  });

  it("only lets the user opt unrestricted / metre in, and removes everything on uninstall", async () => {
    const { manager } = await setup();
    const preview = await manager.preview("npm:@fixture/dsh-echo@1.0.0");
    const record = await manager.confirm(preview.token, { acceptedPermissions: [] });
    await expect(manager.setAgentAccess(record.id, "main", true)).rejects.toThrow("默认就能用");
    expect((await manager.setAgentAccess(record.id, "Metre", true)).allowAgents).toEqual(["metre"]);
    await manager.credentialStore(record.id).set("K", "v");
    expect(await manager.remove(record.id)).toBe(true);
    expect(await manager.list()).toEqual([]);
    await expect(fs.access(manager.pluginDir(record.id))).rejects.toThrow();
    expect(await manager.credentialStore(record.id).get("K")).toBeUndefined();
  });
});

describe("CommunityPluginHost", () => {
  async function installEcho() {
    const ctx = await setup();
    const preview = await ctx.manager.preview("npm:@fixture/dsh-echo@1.0.0");
    const record = await ctx.manager.confirm(preview.token, { acceptedPermissions: [] });
    const host = new CommunityPluginHost(ctx.manager);
    hosts.push(host);
    return { ...ctx, record, host };
  }

  it("exposes community tools to ordinary modes but not to unrestricted or Metre by default", async () => {
    const { host, manager, record } = await installEcho();
    const report = await host.ensureLoaded();
    expect(report).toEqual({ loaded: [record.id], failed: [] });
    expect(host.listTools("main").map((tool) => tool.id)).toEqual(["fixture-dsh-echo/echo"]);
    expect(host.listTools("unrestricted")).toEqual([]);
    expect(host.listTools("metre")).toEqual([]);
    await expect(
      host.call("fixture-dsh-echo/echo", { text: "x" }, { agentId: "metre" }),
    ).resolves.toMatchObject({
      ok: false,
      code: "UNKNOWN_TOOL",
    });
    await expect(
      host.call("fixture-dsh-echo/echo", { text: "x" }, { agentId: "main" }),
    ).resolves.toMatchObject({
      ok: true,
      text: "echo: x",
    });
    expect((await manager.get(record.id))?.tools).toEqual([
      { name: "echo", description: "Echo the given text back." },
    ]);

    await manager.setAgentAccess(record.id, "metre", true);
    await host.reload();
    expect(host.listTools("metre").map((tool) => tool.id)).toEqual(["fixture-dsh-echo/echo"]);
    expect(host.listTools("unrestricted")).toEqual([]);
  });

  it("disables a plugin whose files changed after the user approved them", async () => {
    const { host, manager, record } = await installEcho();
    await fs.appendFile(path.join(manager.pluginDir(record.id), "index.js"), "\n// changed\n");
    const report = await host.ensureLoaded();
    expect(report.loaded).toEqual([]);
    expect(report.failed[0].reason).toContain("不一致");
    expect(host.listTools("main")).toEqual([]);
  });

  it("does not load disabled plugins", async () => {
    const { host, manager, record } = await installEcho();
    await manager.setEnabled(record.id, false);
    expect(await host.ensureLoaded()).toEqual({ loaded: [], failed: [] });
  });
});
