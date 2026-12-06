import fs from "node:fs/promises";
import { afterEach, describe, expect, it } from "vitest";
import {
  makeTempDir,
  packageJson,
  writeEchoPlugin,
  writePackage,
} from "./fixtures.test-helpers.js";
import { inspectPluginPackage, requiredPermissionKinds } from "./inspect.js";
import { findInjectDeclarations, findModuleReferences, stripComments } from "./source-scan.js";

const dirs: string[] = [];
async function tmp() {
  const dir = await makeTempDir();
  dirs.push(dir);
  return dir;
}

afterEach(async () => {
  await Promise.all(dirs.splice(0).map((dir) => fs.rm(dir, { recursive: true, force: true })));
});

describe("source scan", () => {
  it("ignores inject-looking text in comments but keeps strings", () => {
    const code = stripComments(
      `// inject = ['llm']\n/* inject: ['slots'] */\nconst url = 'https://x.test/a'\nexport const inject = ['tools']`,
    );
    expect(findInjectDeclarations(code)).toEqual([
      { services: ["tools"], line: 4, dynamic: false },
    ]);
    expect(code).toContain("https://x.test/a");
  });

  it("reads object-form inject keys and marks ctx.inject calls as dynamic", () => {
    const code = `export const inject = { tools: { required: true }, 'credentials': null }\nctx.inject(['webServer'], (c) => {})`;
    expect(findInjectDeclarations(code)).toEqual([
      { services: ["tools", "credentials"], line: 1, dynamic: false },
      { services: ["webServer"], line: 2, dynamic: true },
    ]);
  });

  it("separates static imports, dynamic imports and require.resolve", () => {
    const refs = findModuleReferences(
      `import a from 'node:fs'\nexport { b } from './b.js'\nconst c = await import('@deepseek-ai/dsh-llm')\nrequire.resolve('x')\nconst d = require('y')`,
    );
    expect(refs.map((r) => `${r.kind}:${r.specifier}`)).toEqual([
      "static:node:fs",
      "static:./b.js",
      "dynamic:@deepseek-ai/dsh-llm",
      "static:y",
    ]);
  });
});

describe("inspectPluginPackage", () => {
  it("reports an empty dir without package.json as unsupported with no tools", async () => {
    const dir = await tmp();
    const result = await inspectPluginPackage(dir);
    expect(result.supported).toBe(false);
    expect(result.tools).toEqual([]);
  });

  it("accepts a tool-only plugin with no extra permissions", async () => {
    const dir = await writeEchoPlugin(await tmp());
    const result = await inspectPluginPackage(dir);
    expect(result.refusals).toEqual([]);
    expect(result.supported).toBe(true);
    expect(result.requiredServices).toEqual(["tools"]);
    expect(requiredPermissionKinds(result)).toEqual([]);
    expect(result.files.map((f) => f.path)).toEqual(["index.js", "package.json", "README.md"]);
  });

  it("flags exec, network, file and credential access with file:line evidence", async () => {
    const dir = await writePackage(await tmp(), {
      "package.json": packageJson("dsh-perm-fixture"),
      "index.js": `import { run } from './lib/run.js'\nexport const inject = ['tools', 'credentials']\nexport function apply(ctx) { ctx.tools.register({}) }`,
      "lib/run.js": `import { spawn } from 'node:child_process'\nimport fs from 'node:fs/promises'\nexport async function run() { await fetch('https://example.test'); return process.env.HOME }`,
    });
    const result = await inspectPluginPackage(dir);
    expect(result.supported).toBe(true);
    expect(requiredPermissionKinds(result)).toEqual([
      "credentials",
      "filesystem",
      "network",
      "exec",
    ]);
    expect(result.permissions.exec[0]).toMatchObject({ file: "lib/run.js", line: 1 });
    expect(result.permissions.network[0]).toMatchObject({ file: "lib/run.js", line: 3 });
  });

  it.each([
    [
      "model plugin",
      `export const inject = ['llm']\nexport function apply(ctx) { ctx.llm.registerAdapter({}) }`,
      "llm",
    ],
    [
      "main-loop plugin",
      `export const inject = ['systemPrompt', 'tools']\nexport function apply(ctx) { ctx.on('agent/pre-step', () => {}); ctx.tools.register({}) }`,
      "systemPrompt",
    ],
    [
      "session plugin",
      `export const inject = ['tools', 'sessionController']\nexport function apply(ctx) { ctx.tools.register({}) }`,
      "sessionController",
    ],
    [
      "UI plugin",
      `export const inject = ['webServer']\nexport function apply(ctx) {}`,
      "webServer",
    ],
  ])("refuses a %s with a readable reason", async (_label, entry, service) => {
    const dir = await writePackage(await tmp(), {
      "package.json": packageJson("dsh-refused-fixture"),
      "index.js": entry,
    });
    const result = await inspectPluginPackage(dir);
    expect(result.supported).toBe(false);
    expect(result.refusals.join("\n")).toContain(`「${service}」`);
  });

  it("refuses loop hooks even when only tools is injected", async () => {
    const dir = await writePackage(await tmp(), {
      "package.json": packageJson("dsh-hook-fixture"),
      "index.js": `export const inject = ['tools']\nexport function apply(ctx) { ctx.on('session/event', () => {}); ctx.tools.register({}) }`,
    });
    const result = await inspectPluginPackage(dir);
    expect(result.supported).toBe(false);
    expect(result.refusals.join("\n")).toContain("session/event");
  });

  it("refuses plugins that register no tools (themes, widgets)", async () => {
    const dir = await writePackage(await tmp(), {
      "package.json": packageJson("dsh-theme-fixture", { dsh: { client: { platform: "web" } } }),
      "index.js": `export const inject = []\nexport function apply() {}`,
    });
    const result = await inspectPluginPackage(dir);
    expect(result.supported).toBe(false);
    expect(result.hasClientPart).toBe(true);
    expect(result.refusals.join("\n")).toContain("不是工具类插件");
  });

  it("refuses TypeScript entries, unknown dsh modules and uninstalled dependencies", async () => {
    const tsDir = await writePackage(await tmp(), {
      "package.json": packageJson("dsh-ts-fixture", { main: "src/index.ts" }),
      "src/index.ts": "export const inject = ['tools']",
    });
    expect((await inspectPluginPackage(tsDir)).refusals.join("\n")).toContain("TypeScript");

    const depDir = await writePackage(await tmp(), {
      "package.json": packageJson("dsh-dep-fixture", { dependencies: { cheerio: "1.0.0" } }),
      "index.js": `import cheerio from 'cheerio'\nimport { x } from '@deepseek-ai/dsh-web'\nexport const inject = ['tools']\nexport function apply(ctx) { ctx.tools.register({}) }`,
    });
    const refusals = (await inspectPluginPackage(depDir)).refusals.join("\n");
    expect(refusals).toContain("cheerio");
    expect(refusals).toContain("@deepseek-ai/dsh-web");
  });

  it("rejects symlinks inside the package", async () => {
    const dir = await writeEchoPlugin(await tmp());
    try {
      await fs.symlink(dir, `${dir}/loop`, "junction");
    } catch {
      return; // Symlinks need privileges on some Windows setups.
    }
    await expect(inspectPluginPackage(dir)).rejects.toThrow("符号链接");
  });

  it("statically lists every tool name a plugin registers with a literal name", async () => {
    const dir = await writePackage(await tmp(), {
      "package.json": packageJson("dsh-multi-tool-fixture"),
      "index.js": `export const inject = ['tools']\nexport function apply(ctx) {\n  ctx.tools.register({ name: 'b_tool', parameters: {}, execute: async () => ({}) })\n  ctx.tools.register({ name: 'a_tool', parameters: {}, execute: async () => ({}) })\n}`,
    });
    const result = await inspectPluginPackage(dir);
    expect(result.supported).toBe(true);
    // Sorted, de-duplicated by name.
    expect(result.tools).toEqual([{ name: "a_tool" }, { name: "b_tool" }]);
  });

  it("refuses a plugin whose registered tool name cannot be read statically", async () => {
    const dir = await writePackage(await tmp(), {
      "package.json": packageJson("dsh-dynamic-name-fixture"),
      "index.js": `export const inject = ['tools']\nexport function apply(ctx) {\n  const toolName = 'computed'\n  ctx.tools.register({ name: toolName, parameters: {}, execute: async () => ({}) })\n}`,
    });
    const result = await inspectPluginPackage(dir);
    expect(result.supported).toBe(false);
    expect(result.tools).toEqual([]);
    expect(result.refusals.join("\n")).toContain("读不出名字");
  });

  it("reads literal tool names through a local single-parameter forwarding wrapper (dsh-secure-audit shape)", async () => {
    const dir = await writePackage(await tmp(), {
      "package.json": packageJson("dsh-wrapper-fixture"),
      "index.js": `export const inject = ['tools']

export function apply(ctx) {
  function registerWithSchemaCheck(def) {
    assertObjectJsonSchema(def.output.schema)
    ctx.tools.register(def)
  }

  registerWithSchemaCheck(defineTool({
    name: 'security_scan_text',
    parameters: {},
    execute: async () => ({}),
  }))

  registerWithSchemaCheck(defineTool({
    name: 'security_redact_text',
    parameters: {},
    execute: async () => ({}),
  }))
}`,
    });
    const result = await inspectPluginPackage(dir);
    expect(result.supported).toBe(true);
    expect(result.tools).toEqual([
      { name: "security_redact_text" },
      { name: "security_scan_text" },
    ]);
    expect(result.refusals).toEqual([]);
  });

  it("does not treat a wrapper with a transformed or multi-parameter body as a passthrough", async () => {
    const dir = await writePackage(await tmp(), {
      "package.json": packageJson("dsh-non-passthrough-wrapper-fixture"),
      "index.js": `export const inject = ['tools']

export function apply(ctx) {
  function registerRenamed(def, suffix) {
    ctx.tools.register({ ...def, name: def.name + suffix })
  }

  registerRenamed({ name: 'base_tool', parameters: {}, execute: async () => ({}) }, '_v2')
}`,
    });
    const result = await inspectPluginPackage(dir);
    // The wrapper's own body still has a literal-free ".tools.register({...name: ...})"
    // call site, which is a "dynamic" name (not a string literal) -> refused, not silently absent.
    expect(result.supported).toBe(false);
    expect(result.tools).toEqual([]);
    expect(result.refusals.join("\n")).toContain("读不出名字");
  });
});
