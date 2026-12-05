// Test fixtures: tiny dsh plugin packages written to temp folders, and a
// fake fetch that serves them as npm / GitHub tarballs.
import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import * as tar from "tar";

export async function makeTempDir(prefix = "dsh-compat-"): Promise<string> {
  return await fs.mkdtemp(path.join(os.tmpdir(), prefix));
}

export async function writePackage(dir: string, files: Record<string, string>): Promise<string> {
  for (const [rel, content] of Object.entries(files)) {
    const abs = path.join(dir, ...rel.split("/"));
    await fs.mkdir(path.dirname(abs), { recursive: true });
    await fs.writeFile(abs, content);
  }
  return dir;
}

export function packageJson(name: string, extra: Record<string, unknown> = {}): string {
  return JSON.stringify(
    {
      name,
      version: "1.0.0",
      description: `${name} fixture`,
      license: "MIT",
      type: "module",
      main: "index.js",
      ...extra,
    },
    null,
    2,
  );
}

/** A tool-only plugin written the way real dsh 0.2.2 plugins are. */
export const ECHO_PLUGIN_ENTRY = `
import z from '@deepseek-ai/schemastery'
import { defineTool } from '@deepseek-ai/dsh-tools'

export const name = 'echo-fixture'
export const inject = ['tools']
export const Config = z.object({ prefix: z.string().default('echo') })

export function apply(ctx, config) {
  ctx.tools.register(defineTool({
    name: 'echo',
    description: 'Echo the given text back.',
    parameters: { text: { type: 'string', required: true, description: 'Text to echo.' } },
    output: {
      schema: { type: 'object', additionalProperties: false, properties: { echoed: { type: 'string', required: true } } },
      render: (_args, value) => [{ type: 'text', text: value.echoed }],
    },
    async execute(args) {
      return { echoed: (config.prefix ?? 'echo') + ': ' + args.text }
    },
  }))
}
`;

export async function writeEchoPlugin(dir: string, name = "dsh-echo-fixture"): Promise<string> {
  return await writePackage(dir, {
    "package.json": packageJson(name, {
      peerDependencies: { "@deepseek-ai/dsh-tools": "^0.2.2-rc.5" },
    }),
    "index.js": ECHO_PLUGIN_ENTRY,
    "README.md": "# echo\n",
  });
}

/** Pack `dir` as `<top>/...` gzip tarball bytes (npm uses `package/`). */
export async function packDir(dir: string, top = "package"): Promise<Buffer> {
  const stage = await makeTempDir("dsh-compat-pack-");
  const root = path.join(stage, top);
  await fs.cp(dir, root, { recursive: true });
  const file = path.join(stage, "out.tgz");
  await tar.c({ gzip: true, file, cwd: stage, portable: true }, [top]);
  const data = await fs.readFile(file);
  await fs.rm(stage, { recursive: true, force: true });
  return data;
}

export function sha512Integrity(data: Buffer): string {
  return `sha512-${createHash("sha512").update(data).digest("base64")}`;
}

type Route = { status?: number; body: Buffer | string; type?: string };

export function fakeFetch(routes: Record<string, Route>) {
  const calls: string[] = [];
  const impl = async (url: string) => {
    calls.push(url);
    const route = routes[url];
    if (!route) {
      return new Response("not found", { status: 404 });
    }
    const body = typeof route.body === "string" ? route.body : new Uint8Array(route.body);
    return new Response(body, {
      status: route.status ?? 200,
      headers: { "content-type": route.type ?? "application/octet-stream" },
    });
  };
  return { impl, calls };
}

export function npmRoutes(
  name: string,
  version: string,
  tarball: Buffer,
  integrity = sha512Integrity(tarball),
) {
  const tarballUrl = `https://registry.npmjs.org/${name}/-/${name.split("/").pop()}-${version}.tgz`;
  const manifest = JSON.stringify({ name, version, dist: { tarball: tarballUrl, integrity } });
  const encoded = name.replace("/", "%2f");
  return {
    [`https://registry.npmjs.org/${encoded}/${version}`]: {
      body: manifest,
      type: "application/json",
    },
    [`https://registry.npmjs.org/${encoded}/latest`]: { body: manifest, type: "application/json" },
    [tarballUrl]: { body: tarball },
  } satisfies Record<string, Route>;
}

export function githubRoutes(repo: string, commit: string, tarball: Buffer, ref = "HEAD") {
  return {
    [`https://api.github.com/repos/${repo}/commits/${ref}`]: { body: `${commit}\n` },
    [`https://codeload.github.com/${repo}/tar.gz/${commit}`]: { body: tarball },
  } satisfies Record<string, Route>;
}
