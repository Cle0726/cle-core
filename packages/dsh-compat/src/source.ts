// Where a community plugin comes from. Every install is pinned: GitHub
// sources to a full commit SHA, npm sources to an exact version plus the
// registry's sha512 integrity. Nothing is ever re-fetched automatically.
import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import * as tar from "tar";
import { LIMITS } from "./inspect.js";

export type ParsedSource =
  | { kind: "github"; owner: string; repo: string; ref?: string; subdir?: string }
  | { kind: "npm"; name: string; version?: string };

export type ResolvedSource =
  | { kind: "github"; repo: string; commit: string; subdir?: string; url: string }
  | { kind: "npm"; name: string; version: string; integrity: string; tarball: string };

export type FetchLike = (
  url: string,
  init?: { headers?: Record<string, string>; signal?: AbortSignal },
) => Promise<Response>;

const GH_NAME = /^[A-Za-z0-9_.-]{1,100}$/;
const NPM_NAME = /^(?:@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*$/;
const NPM_VERSION = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/;

export class SourceError extends Error {}

export function parseSource(input: string): ParsedSource {
  const text = input.trim();
  if (text.startsWith("npm:")) {
    const rest = text.slice(4);
    const at = rest.lastIndexOf("@");
    const name = at > 0 ? rest.slice(0, at) : rest;
    const version = at > 0 ? rest.slice(at + 1) : undefined;
    if (!NPM_NAME.test(name)) {
      throw new SourceError(`npm 包名不对：${name}`);
    }
    if (version !== undefined && !NPM_VERSION.test(version)) {
      throw new SourceError(`npm 版本要写完整的版本号（例如 1.2.3），不能写范围：${version}`);
    }
    return { kind: "npm", name, ...(version ? { version } : {}) };
  }
  let ghPath: string | undefined;
  if (text.startsWith("github:")) {
    ghPath = text.slice(7);
  } else {
    let url: URL;
    try {
      url = new URL(text);
    } catch {
      throw new SourceError(
        "来源要写成 GitHub 仓库地址（https://github.com/作者/仓库）或 npm:包名@版本。",
      );
    }
    if (url.protocol !== "https:" || url.hostname.toLowerCase() !== "github.com") {
      throw new SourceError("只支持 https://github.com/ 上的仓库，或 npm:包名@版本。");
    }
    if (url.search || url.hash) {
      throw new SourceError("仓库地址不要带 ? 或 # 后面的部分。");
    }
    ghPath = url.pathname.replace(/^\/+|\/+$/g, "").replace(/\.git$/, "");
  }
  const [refPart, ...rest] = ghPath.split("@");
  const segments = refPart.split("/").filter(Boolean);
  const [owner, repo, marker, ref, ...subdirParts] = segments;
  if (!owner || !repo || !GH_NAME.test(owner) || !GH_NAME.test(repo)) {
    throw new SourceError(`看不懂这个 GitHub 地址：${text}`);
  }
  if (marker !== undefined && marker !== "tree") {
    throw new SourceError("GitHub 地址只支持仓库首页或 /tree/<分支或提交>/<子目录>。");
  }
  const subdir = subdirParts.join("/");
  if (subdirParts.some((part) => part === ".." || part === ".")) {
    throw new SourceError("子目录里不能有 . 或 ..");
  }
  const pinnedRef = ref ?? (rest.length > 0 ? rest.join("@") : undefined);
  return {
    kind: "github",
    owner,
    repo,
    ...(pinnedRef ? { ref: pinnedRef } : {}),
    ...(subdir ? { subdir } : {}),
  };
}

export function describeResolved(source: ResolvedSource): string {
  return source.kind === "github"
    ? `GitHub ${source.repo}@${source.commit}${source.subdir ? `（子目录 ${source.subdir}）` : ""}`
    : `npm ${source.name}@${source.version}（${source.integrity.slice(0, 24)}…）`;
}

async function readCapped(response: Response): Promise<Buffer> {
  const declared = Number(response.headers.get("content-length") ?? "0");
  if (declared > LIMITS.maxBytes) {
    throw new SourceError(`下载内容超过 ${LIMITS.maxBytes / 1024 / 1024} MB 上限。`);
  }
  const chunks: Buffer[] = [];
  let total = 0;
  if (!response.body) {
    return Buffer.alloc(0);
  }
  for await (const chunk of response.body as unknown as AsyncIterable<Uint8Array>) {
    total += chunk.length;
    if (total > LIMITS.maxBytes) {
      throw new SourceError(`下载内容超过 ${LIMITS.maxBytes / 1024 / 1024} MB 上限。`);
    }
    chunks.push(Buffer.from(chunk));
  }
  return Buffer.concat(chunks);
}

async function getOk(
  fetchImpl: FetchLike,
  url: string,
  headers: Record<string, string>,
  signal?: AbortSignal,
) {
  let response: Response;
  try {
    response = await fetchImpl(url, { headers, ...(signal ? { signal } : {}) });
  } catch (error) {
    throw new SourceError(`下载失败，请检查网络后重试（${(error as Error).message}）。`, {
      cause: error,
    });
  }
  if (!response.ok) {
    throw new SourceError(`下载失败：${url} 返回 ${response.status}。`);
  }
  return response;
}

/** Extract a gzip tarball, dropping the top-level folder and any links. */
export async function extractTarball(data: Buffer, destDir: string): Promise<void> {
  await fs.mkdir(destDir, { recursive: true });
  const archive = path.join(destDir, "..", `${path.basename(destDir)}.tgz`);
  await fs.writeFile(archive, data);
  const rejected: string[] = [];
  try {
    await tar.x({
      file: archive,
      cwd: destDir,
      strip: 1,
      strict: true,
      filter: (entryPath, entry) => {
        const type = (entry as { type?: string }).type;
        if (
          type &&
          type !== "File" &&
          type !== "Directory" &&
          type !== "OldFile" &&
          type !== "ContiguousFile"
        ) {
          rejected.push(entryPath);
          return false;
        }
        return true;
      },
    });
  } finally {
    await fs.rm(archive, { force: true });
  }
  if (rejected.length > 0) {
    throw new SourceError(
      `插件包里有链接文件（${rejected.slice(0, 3).join("、")}），出于安全不安装。`,
    );
  }
}

export async function downloadSource(
  parsed: ParsedSource,
  destDir: string,
  options: { fetchImpl?: FetchLike; signal?: AbortSignal } = {},
): Promise<{ packageDir: string; resolved: ResolvedSource }> {
  const fetchImpl: FetchLike = options.fetchImpl ?? ((url, init) => fetch(url, init));
  if (parsed.kind === "npm") {
    const meta = await getOk(
      fetchImpl,
      `https://registry.npmjs.org/${parsed.name.replace("/", "%2f")}/${parsed.version ?? "latest"}`,
      { accept: "application/json" },
      options.signal,
    );
    const manifest = (await meta.json()) as {
      version?: string;
      dist?: { tarball?: string; integrity?: string };
    };
    const tarball = manifest.dist?.tarball;
    const integrity = manifest.dist?.integrity;
    if (!manifest.version || !tarball || !integrity?.startsWith("sha512-")) {
      throw new SourceError("npm 上的包信息不完整（缺少版本、下载地址或 sha512 校验值）。");
    }
    if (new URL(tarball).hostname !== "registry.npmjs.org") {
      throw new SourceError(`npm 包下载地址不在 registry.npmjs.org：${tarball}`);
    }
    const data = await readCapped(await getOk(fetchImpl, tarball, {}, options.signal));
    const digest = `sha512-${createHash("sha512").update(data).digest("base64")}`;
    if (digest !== integrity) {
      throw new SourceError("下载的 npm 包和 npm 登记的校验值对不上，已放弃。");
    }
    await extractTarball(data, destDir);
    return {
      packageDir: destDir,
      resolved: { kind: "npm", name: parsed.name, version: manifest.version, integrity, tarball },
    };
  }
  const repo = `${parsed.owner}/${parsed.repo}`;
  const shaResponse = await getOk(
    fetchImpl,
    `https://api.github.com/repos/${repo}/commits/${encodeURIComponent(parsed.ref ?? "HEAD")}`,
    { accept: "application/vnd.github.sha" },
    options.signal,
  );
  const commit = (await shaResponse.text()).trim();
  if (!/^[0-9a-f]{40}$/.test(commit)) {
    throw new SourceError(`没能确定 ${repo} 的提交号。`);
  }
  const data = await readCapped(
    await getOk(
      fetchImpl,
      `https://codeload.github.com/${repo}/tar.gz/${commit}`,
      {},
      options.signal,
    ),
  );
  await extractTarball(data, destDir);
  const packageDir = parsed.subdir ? path.join(destDir, ...parsed.subdir.split("/")) : destDir;
  try {
    await fs.access(path.join(packageDir, "package.json"));
  } catch {
    throw new SourceError(
      `${parsed.subdir ? `子目录 ${parsed.subdir}` : "仓库根目录"}里没有 package.json，不是 dsh 插件包。`,
    );
  }
  return {
    packageDir,
    resolved: {
      kind: "github",
      repo,
      commit,
      ...(parsed.subdir ? { subdir: parsed.subdir } : {}),
      url: `https://github.com/${repo}/tree/${commit}${parsed.subdir ? `/${parsed.subdir}` : ""}`,
    },
  };
}
