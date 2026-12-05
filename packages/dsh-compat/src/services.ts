// Stand-ins for the four dsh host services a tool plugin may inject:
// `tools`, `credentials`, `fs` and `web`. Each is a real Cordis service, so
// registrations follow the plugin's own lifetime exactly as in dsh.
import { AsyncLocalStorage } from "node:async_hooks";
import fs from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { Service, type Context } from "./vendor/cordis/index.js";
import { HarnessError } from "./vendor/dsh-error/index.js";
import { assertSupportedJsonSchema } from "./vendor/dsh-tools/json-schema.js";

/** dsh `ToolDefinition` as registered by plugins (see dsh contracts.ts). */
export type DshToolDefinition = {
  name: string;
  description?: string;
  parameters?: Record<string, unknown>;
  timeoutMs?: number;
  output: {
    schema: unknown;
    render(args: unknown, value: unknown): unknown[];
    presentationMeta?(args: unknown, value: unknown): unknown;
  };
  execute(args: unknown, exec: Record<string, unknown>): Promise<unknown>;
};

export class UnsupportedHostFeatureError extends HarnessError {
  constructor(feature: string) {
    super(`兼容层不支持 ${feature}：只支持工具类插件。`, "CLE_DSH_COMPAT_UNSUPPORTED");
  }
}

const RUN_CODE_NAME = "run_code";

/** Per-call context so file access can follow the calling agent's workspace. */
export type CallScope = { workspaceDir?: string };
export const callScope = new AsyncLocalStorage<CallScope>();

// Cordis services must not be constructed through `new` by plugins; the
// runtime provides them with `ctx.plugin(ServiceClass, options)`.

export class CompatToolsService extends Service {
  readonly registered = new Map<string, DshToolDefinition>();

  constructor(ctx: Context) {
    super(ctx, "tools");
  }

  /** Mirrors the registration checks of `ToolsService.register` in dsh 0.2.2-rc.5. */
  register(definition: DshToolDefinition, _options: { when?: unknown } = {}): () => void {
    const name = definition?.name;
    if (typeof name !== "string" || name.trim() === "") {
      throw new TypeError("tool definition must have a name");
    }
    const output = (definition as Partial<DshToolDefinition>).output;
    if (
      output === undefined ||
      typeof output !== "object" ||
      typeof output.render !== "function" ||
      (output.presentationMeta !== undefined && typeof output.presentationMeta !== "function")
    ) {
      throw new TypeError(
        `tool "${name}" must declare output { schema, render, presentationMeta? }`,
      );
    }
    assertSupportedJsonSchema(output.schema);
    const timeoutMs = definition.timeoutMs;
    if (timeoutMs !== undefined && (!Number.isFinite(timeoutMs) || timeoutMs <= 0)) {
      throw new TypeError(`tool "${name}" timeoutMs must be a positive finite number`);
    }
    if (typeof definition.execute !== "function") {
      throw new TypeError(`tool "${name}" must have an execute function`);
    }
    if (name === RUN_CODE_NAME) {
      throw new Error(`tool name "${RUN_CODE_NAME}" is reserved and cannot be registered`);
    }
    if (this.registered.has(name)) {
      throw new Error(`tool "${name}" is already registered`);
    }
    const registered = this.registered;
    const dispose = this.ctx.effect(() => {
      registered.set(name, definition);
      return () => {
        if (registered.get(name) === definition) {
          registered.delete(name);
        }
      };
    }, "tools.register()");
    return () => void dispose();
  }

  get(name: string): DshToolDefinition | undefined {
    return this.registered.get(name);
  }

  restrict(): never {
    throw new UnsupportedHostFeatureError("tools.restrict()（限制其他智能体的工具）");
  }

  guard(): never {
    throw new UnsupportedHostFeatureError("tools.guard()（拦截其他工具的执行）");
  }

  setExecutor(): never {
    throw new UnsupportedHostFeatureError("tools.setExecutor()（替换工具执行器）");
  }

  execute(): never {
    throw new UnsupportedHostFeatureError("tools.execute()（直接调度工具批次）");
  }
}

export type CredentialStore = {
  get(ref: string): Promise<string | undefined>;
  set(ref: string, value: string): Promise<void>;
  unset(ref: string): Promise<void>;
};

export type CredentialsOptions = { store: CredentialStore };

const CREDENTIAL_REF = /^[A-Za-z_][A-Za-z0-9_]*$/;

function assertRef(ref: unknown): string {
  if (typeof ref !== "string" || !CREDENTIAL_REF.test(ref)) {
    throw new TypeError(`credential ref "${String(ref)}" must match ${String(CREDENTIAL_REF)}`);
  }
  return ref;
}

/**
 * Plugin-scoped credential store. Values are only what the user saved for this
 * plugin; the host's own keys and environment are never exposed.
 */
export class CompatCredentialsService extends Service {
  private readonly store: CredentialStore;

  constructor(ctx: Context, options: CredentialsOptions) {
    super(ctx, "credentials");
    this.store = options.store;
  }

  async resolve(ref: string): Promise<{ value: string; source: string } | undefined> {
    const value = await this.store.get(assertRef(ref));
    return value === undefined ? undefined : { value, source: "c.le-community-plugin" };
  }

  async describe(ref: string): Promise<{ configured: boolean; writable: boolean }> {
    return { configured: (await this.store.get(assertRef(ref))) !== undefined, writable: true };
  }

  async set(ref: string, value: string): Promise<void> {
    await this.store.set(assertRef(ref), String(value));
  }

  async unset(ref: string): Promise<void> {
    await this.store.unset(assertRef(ref));
  }

  async readRecord(): Promise<undefined> {
    return undefined;
  }

  async describeRecord(): Promise<{ configured: boolean; writable: boolean }> {
    return { configured: false, writable: false };
  }

  async listRecords(): Promise<readonly never[]> {
    return [];
  }

  modifyRecord(): never {
    throw new UnsupportedHostFeatureError("credentials.modifyRecord()（登录记录）");
  }

  deleteRecord(): never {
    throw new UnsupportedHostFeatureError("credentials.deleteRecord()（登录记录）");
  }
}

export class FsAccessError extends HarnessError {
  constructor(message: string, code: string) {
    super(message, code);
  }
}

type FsTarget = { targetKey: string; displayPath: string };

export type FsOptions = {
  /** Always-allowed directory: the plugin's own data folder. */
  dataDir: string;
};

function isInside(parent: string, child: string): boolean {
  const rel = path.relative(parent, child);
  return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
}

/**
 * File access confined to the plugin's data folder plus, during a tool call,
 * the calling agent's workspace. Paths outside are refused.
 */
export class CompatFsService extends Service {
  private readonly dataDir: string;

  constructor(ctx: Context, options: FsOptions) {
    super(ctx, "fs");
    this.dataDir = path.resolve(options.dataDir);
  }

  private roots(): string[] {
    const workspace = callScope.getStore()?.workspaceDir;
    return workspace ? [this.dataDir, path.resolve(workspace)] : [this.dataDir];
  }

  private async check(abs: string): Promise<string> {
    let real = abs;
    try {
      real = await fs.realpath(abs);
    } catch {
      // Not created yet: check the lexical path.
    }
    const roots = this.roots();
    if (!roots.some((root) => isInside(root, abs) && isInside(root, real))) {
      throw new FsAccessError(
        `路径 ${abs} 不在允许范围内（只能访问插件自己的数据目录和当前工作区）。`,
        "FS_PERMISSION_DENIED",
      );
    }
    return abs;
  }

  async resolve(p: string, opts: { cwd?: string } = {}): Promise<FsTarget> {
    const base = opts.cwd ?? this.roots().at(-1) ?? this.dataDir;
    const abs = await this.check(path.resolve(base, p));
    return { targetKey: abs, displayPath: abs };
  }

  processPath(target: FsTarget): string {
    return target.targetKey;
  }

  fileUrl(target: FsTarget): string {
    return pathToFileURL(target.targetKey).href;
  }

  contains(parent: FsTarget, child: FsTarget): boolean {
    return isInside(parent.targetKey, child.targetKey);
  }

  async stat(target: FsTarget) {
    const abs = await this.check(target.targetKey);
    try {
      const st = await fs.stat(abs);
      return {
        version: `${st.mtimeMs}:${st.size}`,
        type: st.isFile() ? "file" : st.isDirectory() ? "directory" : "other",
        size: st.size,
      };
    } catch {
      return undefined;
    }
  }

  async readText(target: FsTarget): Promise<string> {
    return await fs.readFile(await this.check(target.targetKey), "utf8");
  }

  async readBytes(target: FsTarget, _signal: AbortSignal | undefined, maxBytes: number) {
    const data = await fs.readFile(await this.check(target.targetKey));
    if (data.length > maxBytes) {
      throw new FsAccessError(`文件超过 ${maxBytes} 字节上限。`, "FS_TOO_LARGE");
    }
    return new Uint8Array(data);
  }

  async listDir(target: FsTarget) {
    const abs = await this.check(target.targetKey);
    const entries = await fs.readdir(abs, { withFileTypes: true });
    return entries.map((entry) => {
      const child = path.join(abs, entry.name);
      return {
        name: entry.name,
        type: entry.isFile() ? "file" : entry.isDirectory() ? "directory" : "other",
        target: { targetKey: child, displayPath: child },
      };
    });
  }

  async writeText(target: FsTarget, content: string) {
    const abs = await this.check(target.targetKey);
    let before: string | null = null;
    try {
      before = await fs.readFile(abs, "utf8");
    } catch {
      before = null;
    }
    await fs.mkdir(path.dirname(abs), { recursive: true });
    await fs.writeFile(abs, content, "utf8");
    const st = await fs.stat(abs);
    return {
      operation: before === null ? "create" : "update",
      version: `${st.mtimeMs}:${st.size}`,
      before,
      after: content,
    };
  }

  async deleteFile(target: FsTarget) {
    const abs = await this.check(target.targetKey);
    let before: string | null = null;
    try {
      before = await fs.readFile(abs, "utf8");
    } catch {
      before = null;
    }
    await fs.rm(abs, { force: true });
    return { before };
  }

  lstat(): never {
    throw new UnsupportedHostFeatureError("fs.lstat()");
  }

  streamText(): never {
    throw new UnsupportedHostFeatureError("fs.streamText()");
  }

  readByteRange(): never {
    throw new UnsupportedHostFeatureError("fs.readByteRange()");
  }

  editText(): never {
    throw new UnsupportedHostFeatureError("fs.editText()");
  }

  patchText(): never {
    throw new UnsupportedHostFeatureError("fs.patchText()");
  }

  moveFile(): never {
    throw new UnsupportedHostFeatureError("fs.moveFile()");
  }

  watch(): never {
    throw new UnsupportedHostFeatureError("fs.watch()");
  }
}

type WebProvider = {
  id: string;
  available(): boolean;
  search?(request: unknown, signal?: AbortSignal): Promise<unknown>;
  fetch?(request: unknown, signal?: AbortSignal): Promise<unknown>;
};

/** Search / fetch provider registry, as in dsh's `web` service. */
export class CompatWebService extends Service {
  private readonly searchProviders = new Map<string, WebProvider>();
  private readonly fetchProviders = new Map<string, WebProvider>();

  constructor(ctx: Context) {
    super(ctx, "web");
  }

  private add(store: Map<string, WebProvider>, provider: WebProvider): () => void {
    if (store.has(provider.id)) {
      throw new HarnessError(
        `a web provider with id "${provider.id}" is already registered`,
        "WEB_DUPLICATE_PROVIDER",
      );
    }
    const dispose = this.ctx.effect(() => {
      store.set(provider.id, provider);
      return () => store.delete(provider.id);
    }, "web.registerProvider()");
    return () => void dispose();
  }

  registerSearchProvider(provider: WebProvider): () => void {
    return this.add(this.searchProviders, provider);
  }

  registerFetchProvider(provider: WebProvider): () => void {
    return this.add(this.fetchProviders, provider);
  }

  listProviders() {
    const info = (p: WebProvider) => ({ id: p.id, available: p.available() });
    return {
      search: [...this.searchProviders.values()].map(info),
      fetch: [...this.fetchProviders.values()].map(info),
    };
  }

  private pick(store: Map<string, WebProvider>, kind: string): WebProvider {
    for (const provider of store.values()) {
      if (provider.available()) {
        return provider;
      }
    }
    throw new HarnessError(`没有可用的${kind}提供方。`, "WEB_PROVIDER_UNAVAILABLE");
  }

  async search(request: unknown, signal?: AbortSignal): Promise<unknown> {
    return await this.pick(this.searchProviders, "联网搜索").search!(request, signal);
  }

  async fetch(request: unknown, signal?: AbortSignal): Promise<unknown> {
    return await this.pick(this.fetchProviders, "网页抓取").fetch!(request, signal);
  }

  async searchReady(): Promise<boolean> {
    return [...this.searchProviders.values()].some((p) => p.available());
  }

  async fetchReady(): Promise<boolean> {
    return [...this.fetchProviders.values()].some((p) => p.available());
  }
}
