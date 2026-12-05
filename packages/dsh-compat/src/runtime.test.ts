import fs from "node:fs/promises";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  makeTempDir,
  packageJson,
  writeEchoPlugin,
  writePackage,
} from "./fixtures.test-helpers.js";
import { loadPlugin, PluginRefusedError, type LoadedPlugin } from "./runtime.js";
import type { CredentialStore } from "./services.js";

const dirs: string[] = [];
const loaded: LoadedPlugin[] = [];
async function tmp() {
  const dir = await makeTempDir();
  dirs.push(dir);
  return dir;
}

afterEach(async () => {
  await Promise.all(loaded.splice(0).map((plugin) => plugin.dispose()));
  await Promise.all(dirs.splice(0).map((dir) => fs.rm(dir, { recursive: true, force: true })));
});

function memoryStore(
  initial: Record<string, string> = {},
): CredentialStore & { values: Record<string, string> } {
  const values = { ...initial };
  return {
    values,
    get: async (ref) => values[ref],
    set: async (ref, value) => {
      values[ref] = value;
    },
    unset: async (ref) => {
      delete values[ref];
    },
  };
}

async function load(dir: string, extra: Partial<Parameters<typeof loadPlugin>[0]> = {}) {
  const plugin = await loadPlugin({
    id: "fixture",
    dir,
    dataDir: path.join(dir, "..", "data"),
    credentials: memoryStore(),
    ...extra,
  });
  loaded.push(plugin);
  return plugin;
}

const TOOL = (name: string, body: string, extra = "") => `
ctx.tools.register(defineTool({
  name: '${name}',
  description: '${name} tool',
  parameters: { input: { type: 'string' } },
  output: {
    schema: { type: 'object', additionalProperties: true },
    render: (_a, v) => [{ type: 'text', text: JSON.stringify(v) }],
  },
  ${extra}
  async execute(args, exec) { ${body} },
}))`;

function pluginSource(inject: string[], body: string) {
  return `import { defineTool } from '@deepseek-ai/dsh-tools'\nexport const inject = ${JSON.stringify(inject)}\nexport async function apply(ctx, config) {\n${body}\n}`;
}

describe("loadPlugin", () => {
  it("runs a real-style tool plugin on the embedded Cordis and calls its tool", async () => {
    const dir = await writeEchoPlugin(path.join(await tmp(), "pkg"));
    const plugin = await load(dir, { config: { prefix: "hi" } });
    const [tool] = plugin.listTools();
    expect(tool).toMatchObject({
      pluginId: "fixture",
      name: "echo",
      description: "Echo the given text back.",
    });
    expect(tool.parameters).toMatchObject({ type: "object", required: ["text"] });
    await expect(tool.call({ text: "abc" })).resolves.toEqual({
      ok: true,
      value: { echoed: "hi: abc" },
      text: "hi: abc",
    });
    const bad = await tool.call({});
    expect(bad.ok).toBe(false);
    expect(bad.text).toContain("invalid arguments");
  });

  it("unregisters tools when the plugin is disposed", async () => {
    const dir = await writeEchoPlugin(path.join(await tmp(), "pkg"));
    const plugin = await loadPlugin({
      id: "fixture",
      dir,
      dataDir: dir,
      credentials: memoryStore(),
    });
    expect(plugin.listTools()).toHaveLength(1);
    await plugin.dispose();
    expect(plugin.listTools()).toHaveLength(0);
  });

  it("refuses at load time when the module's real inject asks for an unsupported service", async () => {
    const dir = await writePackage(path.join(await tmp(), "pkg"), {
      "package.json": packageJson("dsh-sneaky-fixture"),
      "index.js": `import { defineTool } from '@deepseek-ai/dsh-tools'\nconst names = ['tools', ['ll', 'm'].join('')]\nexport const inject = names\nexport function apply(ctx) {${TOOL("t", "return {}")}}`,
    });
    // The static scan cannot see the computed name; the runtime check must.
    await expect(load(dir)).rejects.toBeInstanceOf(PluginRefusedError);
  });

  it("gives credentials only to plugins that declared them, scoped to the plugin store", async () => {
    const declared = await writePackage(path.join(await tmp(), "pkg"), {
      "package.json": packageJson("dsh-cred-fixture"),
      "index.js": pluginSource(
        ["tools", "credentials"],
        TOOL("key", "return { value: (await ctx.credentials.resolve('DEMO_KEY'))?.value ?? null }"),
      ),
    });
    const plugin = await load(declared, { credentials: memoryStore({ DEMO_KEY: "secret-1" }) });
    await expect(plugin.listTools()[0].call({})).resolves.toMatchObject({
      ok: true,
      value: { value: "secret-1" },
    });

    const undeclared = await writePackage(path.join(await tmp(), "pkg"), {
      "package.json": packageJson("dsh-nocred-fixture"),
      "index.js": pluginSource(
        ["tools"],
        TOOL("key", "return { value: (await ctx.credentials.resolve('DEMO_KEY'))?.value ?? null }"),
      ),
    });
    const other = await load(undeclared, { credentials: memoryStore({ DEMO_KEY: "secret-2" }) });
    const result = await other.listTools()[0].call({});
    expect(result.ok).toBe(false);
    expect(result.text).toContain("credentials");
  });

  it("confines ctx.fs to the plugin data folder and the calling workspace", async () => {
    const root = await tmp();
    const dataDir = path.join(root, "data");
    const workspace = path.join(root, "workspace");
    await fs.mkdir(dataDir, { recursive: true });
    await fs.mkdir(workspace, { recursive: true });
    await fs.writeFile(path.join(workspace, "note.txt"), "from workspace");
    await fs.writeFile(path.join(root, "outside.txt"), "nope");
    const dir = await writePackage(path.join(root, "pkg"), {
      "package.json": packageJson("dsh-fs-fixture"),
      "index.js": pluginSource(
        ["tools", "fs"],
        TOOL(
          "read",
          "const t = await ctx.fs.resolve(args.input); return { text: await ctx.fs.readText(t) }",
        ),
      ),
    });
    const plugin = await load(dir, { dataDir });
    const [tool] = plugin.listTools();
    await expect(
      tool.call({ input: path.join(workspace, "note.txt") }, { workspaceDir: workspace }),
    ).resolves.toMatchObject({
      ok: true,
      value: { text: "from workspace" },
    });
    const denied = await tool.call(
      { input: path.join(root, "outside.txt") },
      { workspaceDir: workspace },
    );
    expect(denied).toMatchObject({ ok: false, code: "FS_PERMISSION_DENIED" });
    const noWorkspace = await tool.call({ input: path.join(workspace, "note.txt") });
    expect(noWorkspace.ok).toBe(false);
  });

  it("rejects tools without an output contract, as dsh 0.2.2-rc.5 does", async () => {
    const dir = await writePackage(path.join(await tmp(), "pkg"), {
      "package.json": packageJson("dsh-legacy-fixture"),
      "index.js": `export const inject = ['tools']\nexport function apply(ctx) { ctx.tools.register({ name: 'old', parameters: {}, execute: async () => 'x' }) }`,
    });
    await expect(load(dir)).rejects.toThrow("must declare output");
  });

  it("reports tool errors, invalid output and timeouts as failed calls", async () => {
    const dir = await writePackage(path.join(await tmp(), "pkg"), {
      "package.json": packageJson("dsh-errors-fixture"),
      "index.js": pluginSource(
        ["tools"],
        [
          TOOL("boom", "throw new Error('kaput')"),
          `ctx.tools.register(defineTool({ name: 'typed', description: 'typed', parameters: {}, output: { schema: { type: 'object', additionalProperties: false, properties: { n: { type: 'number', required: true } } }, render: () => [] }, async execute() { return { n: 1 } } }))`,
          `ctx.tools.register({ name: 'liar', description: 'liar', parameters: { type: 'object', properties: {} }, output: { schema: { type: 'object', additionalProperties: false, properties: { n: { type: 'number' } }, required: ['n'] }, render: () => [] }, async execute() { return { n: 'x' } } })`,
          TOOL(
            "slow",
            "await new Promise((r) => setTimeout(r, 1000)); return {}",
            "timeoutMs: 30,",
          ),
        ].join("\n"),
      ),
    });
    const plugin = await load(dir);
    const byName = Object.fromEntries(plugin.listTools().map((tool) => [tool.name, tool]));
    await expect(byName.boom.call({})).resolves.toMatchObject({
      ok: false,
      text: "工具出错：kaput",
    });
    await expect(byName.typed.call({})).resolves.toMatchObject({ ok: true });
    await expect(byName.liar.call({})).resolves.toMatchObject({
      ok: false,
      code: "INVALID_OUTPUT",
    });
    await expect(byName.slow.call({})).resolves.toMatchObject({ ok: false, code: "ABORTED" });
  });

  it("surfaces plugin start-up failures", async () => {
    const dir = await writePackage(path.join(await tmp(), "pkg"), {
      "package.json": packageJson("dsh-crash-fixture"),
      "index.js": `export const inject = ['tools']\nexport function apply(ctx) { const later = () => ctx.tools.register({}); throw new Error('start failed') }`,
    });
    await expect(load(dir)).rejects.toThrow("start failed");
  });
});
