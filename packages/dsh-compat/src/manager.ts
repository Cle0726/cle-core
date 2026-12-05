// Install bookkeeping for community plugins under
// `<stateDir>/community-plugins/`. Installing is always two steps: `preview`
// downloads into a staging folder and inspects it without running it;
// `confirm` (only after the user agreed, including every permission kind the
// preview flagged) moves it into place. There is no update operation: a new
// version is a remove plus a new reviewed install.
import { randomBytes } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import {
  inspectPluginPackage,
  listPackageFiles,
  PERMISSION_LABEL,
  requiredPermissionKinds,
  type PermissionKind,
  type PluginInspection,
} from "./inspect.js";
import { searchMarketPlugins, type MarketSearchParams, type MarketSearchResult } from "./market.js";
import { isGeneratedShimPath } from "./modules.js";
import { DSH_PIN } from "./pin.js";
import { DEFAULT_DENIED_AGENTS } from "./policy.js";
import type { CredentialStore } from "./services.js";
import { downloadSource, parseSource, type FetchLike, type ResolvedSource } from "./source.js";

export const PREVIEW_TTL_MS = 30 * 60 * 1000;

export type InstalledPluginRecord = {
  id: string;
  packageName: string;
  version: string;
  license: string;
  description: string;
  sourceSpec: string;
  source: ResolvedSource;
  installedAt: string;
  dshPin: { tag: string; commit: string };
  entry: string;
  files: Array<{ path: string; size: number; sha256: string }>;
  /** Permission kinds the user explicitly accepted at install time. */
  acceptedPermissions: PermissionKind[];
  enabled: boolean;
  /** Extra opt-in for agents that are denied by default (unrestricted, metre). */
  allowAgents: string[];
  config: Record<string, unknown>;
  /** Tools seen on the last successful load. */
  tools: Array<{ name: string; description: string }>;
};

export type InstallPreview = {
  token: string;
  id: string;
  sourceSpec: string;
  source: ResolvedSource;
  inspection: PluginInspection;
  requiredPermissions: PermissionKind[];
  alreadyInstalled: boolean;
  expiresAt: string;
};

type Registry = { version: 1; plugins: Record<string, InstalledPluginRecord> };

export class CommunityPluginError extends Error {}

export function pluginIdFromPackageName(name: string): string {
  const id = name
    .toLowerCase()
    .replace(/^@/, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 64);
  if (!/^[a-z0-9][a-z0-9-]*$/.test(id)) {
    throw new CommunityPluginError(`无法从包名 ${name} 生成插件编号。`);
  }
  return id;
}

export type CommunityPluginManagerOptions = {
  /** Usually `<stateDir>/community-plugins`. */
  rootDir: string;
  fetchImpl?: FetchLike;
  now?: () => Date;
};

export class CommunityPluginManager {
  readonly rootDir: string;
  private readonly fetchImpl: FetchLike | undefined;
  private readonly now: () => Date;

  constructor(options: CommunityPluginManagerOptions) {
    this.rootDir = path.resolve(options.rootDir);
    this.fetchImpl = options.fetchImpl;
    this.now = options.now ?? (() => new Date());
  }

  private get registryPath() {
    return path.join(this.rootDir, "registry.json");
  }

  pluginDir(id: string) {
    return path.join(this.rootDir, "plugins", id);
  }

  dataDir(id: string) {
    return path.join(this.rootDir, "data", id);
  }

  private stagingDir(token: string) {
    return path.join(this.rootDir, "staging", token);
  }

  private credentialsPath(id: string) {
    return path.join(this.rootDir, "credentials", `${id}.json`);
  }

  async readRegistry(): Promise<Registry> {
    try {
      const parsed = JSON.parse(await fs.readFile(this.registryPath, "utf8")) as Registry;
      if (parsed?.version === 1 && parsed.plugins && typeof parsed.plugins === "object") {
        return parsed;
      }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
        throw new CommunityPluginError(`社区插件登记表损坏：${(error as Error).message}`);
      }
    }
    return { version: 1, plugins: {} };
  }

  private async writeRegistry(registry: Registry): Promise<void> {
    await fs.mkdir(this.rootDir, { recursive: true });
    const tmp = `${this.registryPath}.${process.pid}.tmp`;
    await fs.writeFile(tmp, `${JSON.stringify(registry, null, 2)}\n`, "utf8");
    await fs.rename(tmp, this.registryPath);
  }

  async list(): Promise<InstalledPluginRecord[]> {
    return Object.values((await this.readRegistry()).plugins).sort((a, b) =>
      a.id.localeCompare(b.id),
    );
  }

  async get(id: string): Promise<InstalledPluginRecord | undefined> {
    return (await this.readRegistry()).plugins[id];
  }

  private async cleanupStaleStaging(): Promise<void> {
    const root = path.join(this.rootDir, "staging");
    let entries: string[] = [];
    try {
      entries = await fs.readdir(root);
    } catch {
      return;
    }
    const now = this.now().getTime();
    for (const entry of entries) {
      try {
        const meta = JSON.parse(
          await fs.readFile(path.join(root, entry, "preview.json"), "utf8"),
        ) as InstallPreview;
        if (Date.parse(meta.expiresAt) > now) {
          continue;
        }
      } catch {
        // Unreadable or half-written staging folder: remove it.
      }
      await fs.rm(path.join(root, entry), { recursive: true, force: true });
    }
  }

  /** Download and inspect without running anything. */
  async preview(
    sourceSpec: string,
    options: { signal?: AbortSignal } = {},
  ): Promise<InstallPreview> {
    const parsed = parseSource(sourceSpec);
    await this.cleanupStaleStaging();
    const token = randomBytes(12).toString("hex");
    const staging = this.stagingDir(token);
    try {
      const { packageDir, resolved } = await downloadSource(
        parsed,
        path.join(staging, "download"),
        {
          ...(this.fetchImpl ? { fetchImpl: this.fetchImpl } : {}),
          ...(options.signal ? { signal: options.signal } : {}),
        },
      );
      const inspection = await inspectPluginPackage(packageDir);
      const id = pluginIdFromPackageName(inspection.packageName);
      const preview: InstallPreview = {
        token,
        id,
        sourceSpec: sourceSpec.trim(),
        source: resolved,
        inspection,
        requiredPermissions: requiredPermissionKinds(inspection),
        alreadyInstalled: Boolean((await this.readRegistry()).plugins[id]),
        expiresAt: new Date(this.now().getTime() + PREVIEW_TTL_MS).toISOString(),
      };
      if (!inspection.supported || preview.alreadyInstalled) {
        await fs.rm(staging, { recursive: true, force: true });
        return { ...preview, token: "" };
      }
      await fs.writeFile(
        path.join(staging, "preview.json"),
        JSON.stringify({ ...preview, packageDir: path.relative(staging, packageDir) }),
      );
      return preview;
    } catch (error) {
      await fs.rm(staging, { recursive: true, force: true });
      throw error;
    }
  }

  async cancel(token: string): Promise<boolean> {
    if (!/^[0-9a-f]{24}$/.test(token)) {
      return false;
    }
    const dir = this.stagingDir(token);
    try {
      await fs.access(dir);
    } catch {
      return false;
    }
    await fs.rm(dir, { recursive: true, force: true });
    return true;
  }

  /** Backs communityPlugins.market.search; see market.ts for the merge/cache strategy. */
  async searchMarket(
    params: MarketSearchParams,
    options: { signal?: AbortSignal } = {},
  ): Promise<MarketSearchResult> {
    return searchMarketPlugins(params, {
      ...(this.fetchImpl ? { fetchImpl: this.fetchImpl } : {}),
      ...(options.signal ? { signal: options.signal } : {}),
    });
  }

  /**
   * Install a previewed plugin. `acceptedPermissions` must list every
   * permission kind the preview flagged; the caller collects that consent.
   */
  async confirm(
    token: string,
    consent: { acceptedPermissions: readonly PermissionKind[] },
  ): Promise<InstalledPluginRecord> {
    if (!/^[0-9a-f]{24}$/.test(token)) {
      throw new CommunityPluginError("预览编号不对。");
    }
    const staging = this.stagingDir(token);
    let meta: InstallPreview & { packageDir: string };
    try {
      meta = JSON.parse(
        await fs.readFile(path.join(staging, "preview.json"), "utf8"),
      ) as InstallPreview & {
        packageDir: string;
      };
    } catch {
      throw new CommunityPluginError("预览已过期或没有找到，请重新预览。");
    }
    if (Date.parse(meta.expiresAt) <= this.now().getTime()) {
      await fs.rm(staging, { recursive: true, force: true });
      throw new CommunityPluginError("预览已过期，请重新预览。");
    }
    const missing = meta.requiredPermissions.filter(
      (kind) => !consent.acceptedPermissions.includes(kind),
    );
    if (missing.length > 0) {
      throw new CommunityPluginError(
        `还没有同意这些权限：${missing.map((kind) => PERMISSION_LABEL[kind]).join("；")}。`,
      );
    }
    const packageDir = path.join(staging, meta.packageDir);
    // Re-hash: what gets installed must be exactly what was shown.
    const files = await listPackageFiles(packageDir);
    const shown = new Map(meta.inspection.files.map((file) => [file.path, file.sha256]));
    if (files.length !== shown.size || files.some((file) => shown.get(file.path) !== file.sha256)) {
      await fs.rm(staging, { recursive: true, force: true });
      throw new CommunityPluginError("预览之后插件文件被改动过，已放弃安装，请重新预览。");
    }
    const registry = await this.readRegistry();
    if (registry.plugins[meta.id]) {
      throw new CommunityPluginError(
        `${meta.id} 已经装过了。社区插件不更新：要换版本请先卸载再重新安装。`,
      );
    }
    const target = this.pluginDir(meta.id);
    await fs.rm(target, { recursive: true, force: true });
    await fs.mkdir(path.dirname(target), { recursive: true });
    await fs.rename(packageDir, target);
    await fs.rm(staging, { recursive: true, force: true });
    await fs.mkdir(this.dataDir(meta.id), { recursive: true });
    const record: InstalledPluginRecord = {
      id: meta.id,
      packageName: meta.inspection.packageName,
      version: meta.inspection.version,
      license: meta.inspection.license,
      description: meta.inspection.description,
      sourceSpec: meta.sourceSpec,
      source: meta.source,
      installedAt: this.now().toISOString(),
      dshPin: { tag: DSH_PIN.tag, commit: DSH_PIN.commit },
      entry: meta.inspection.entry,
      files,
      acceptedPermissions: [...meta.requiredPermissions],
      enabled: true,
      allowAgents: [],
      config: {},
      tools: [],
    };
    registry.plugins[record.id] = record;
    await this.writeRegistry(registry);
    return record;
  }

  async remove(id: string): Promise<boolean> {
    const registry = await this.readRegistry();
    const existed = Boolean(registry.plugins[id]);
    delete registry.plugins[id];
    if (existed) {
      await this.writeRegistry(registry);
    }
    await fs.rm(this.pluginDir(id), { recursive: true, force: true });
    await fs.rm(this.dataDir(id), { recursive: true, force: true });
    await fs.rm(this.credentialsPath(id), { force: true });
    return existed;
  }

  private async update(id: string, mutate: (record: InstalledPluginRecord) => void) {
    const registry = await this.readRegistry();
    const record = registry.plugins[id];
    if (!record) {
      throw new CommunityPluginError(`没有安装 ${id}。`);
    }
    mutate(record);
    await this.writeRegistry(registry);
    return record;
  }

  async setEnabled(id: string, enabled: boolean) {
    return await this.update(id, (record) => {
      record.enabled = enabled;
    });
  }

  /** Opt a plugin in (or out) for an agent that is denied by default. */
  async setAgentAccess(id: string, agentId: string, allowed: boolean) {
    const agent = agentId.trim().toLowerCase();
    if (!(DEFAULT_DENIED_AGENTS as readonly string[]).includes(agent)) {
      throw new CommunityPluginError(
        `只有 ${DEFAULT_DENIED_AGENTS.join("、")} 需要单独打开；其他模式默认就能用已安装的社区插件。`,
      );
    }
    return await this.update(id, (record) => {
      const rest = record.allowAgents.filter((entry) => entry !== agent);
      record.allowAgents = allowed ? [...rest, agent] : rest;
    });
  }

  async setConfig(id: string, config: Record<string, unknown>) {
    return await this.update(id, (record) => {
      record.config = config;
    });
  }

  async recordTools(id: string, tools: Array<{ name: string; description: string }>) {
    return await this.update(id, (record) => {
      record.tools = tools;
    });
  }

  /** Paths whose content no longer matches what the user approved. */
  async verifyIntegrity(record: InstalledPluginRecord): Promise<string[]> {
    let current: Array<{ path: string; sha256: string }>;
    try {
      current = (await listPackageFiles(this.pluginDir(record.id))).filter(
        (file) => !isGeneratedShimPath(file.path),
      );
    } catch (error) {
      return [`(${(error as Error).message})`];
    }
    const approved = new Map(record.files.map((file) => [file.path, file.sha256]));
    const changed = current
      .filter((file) => approved.get(file.path) !== file.sha256)
      .map((f) => f.path);
    const seen = new Set(current.map((file) => file.path));
    const missing = record.files.filter((file) => !seen.has(file.path)).map((file) => file.path);
    return [...changed, ...missing];
  }

  credentialStore(id: string): CredentialStore {
    const file = this.credentialsPath(id);
    const read = async (): Promise<Record<string, string>> => {
      try {
        return JSON.parse(await fs.readFile(file, "utf8")) as Record<string, string>;
      } catch {
        return {};
      }
    };
    const write = async (values: Record<string, string>) => {
      await fs.mkdir(path.dirname(file), { recursive: true });
      await fs.writeFile(file, `${JSON.stringify(values, null, 2)}\n`, { mode: 0o600 });
    };
    return {
      get: async (ref) => (await read())[ref],
      set: async (ref, value) => {
        await write({ ...(await read()), [ref]: value });
      },
      unset: async (ref) => {
        const values = await read();
        delete values[ref];
        await write(values);
      },
    };
  }
}
