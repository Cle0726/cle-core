// Static inspection of an unpacked dsh plugin package. Produces everything
// the install preview shows (files, services, permissions) and the verdict.
// Plugin code is read, never run.
import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import { builtinModules } from "node:module";
import path from "node:path";
import {
  categorizeEvent,
  describeRefusedEvent,
  describeRefusedService,
  isAllowedService,
  CORDIS_BUILTIN_SERVICES,
} from "./policy.js";
import {
  findEventSubscriptions,
  findInjectDeclarations,
  findModuleReferences,
  findOptionalServiceLookups,
  findToolRegistrations,
  lineOf,
  stripComments,
} from "./source-scan.js";

/** dsh packages the layer supplies to plugins (see modules.ts). */
export const SHIMMED_MODULES = [
  "@deepseek-ai/cordis",
  "@deepseek-ai/schemastery",
  "@deepseek-ai/dsh-tools",
] as const;

export const LIMITS = Object.freeze({ maxFiles: 2000, maxBytes: 50 * 1024 * 1024 });

export type PermissionKind = "credentials" | "filesystem" | "network" | "exec";
export const PERMISSION_KINDS: readonly PermissionKind[] = [
  "credentials",
  "filesystem",
  "network",
  "exec",
];
export const PERMISSION_LABEL: Record<PermissionKind, string> = {
  credentials: "读取或保存凭据（API 密钥、令牌、环境变量）",
  filesystem: "读写你电脑上的文件",
  network: "联网",
  exec: "执行命令 / 启动其他程序",
};

export type Evidence = { file: string; line: number; text: string };
export type InspectedFile = { path: string; size: number; sha256: string };

export type StaticToolSummary = { name: string };

export type PluginInspection = {
  packageName: string;
  version: string;
  description: string;
  license: string;
  entry: string;
  files: InspectedFile[];
  totalBytes: number;
  /** Services the plugin cannot start without (Cordis `inject`). */
  requiredServices: string[];
  /** Services looked up optionally; the layer does not provide them. */
  optionalServices: string[];
  hostEvents: string[];
  hasClientPart: boolean;
  permissions: Record<PermissionKind, Evidence[]>;
  /**
   * Tool names statically read from `ctx.tools.register({ name: '...' })`
   * call sites, without running the plugin. Only present (non-empty) when
   * every registration call in the plugin declared its name as a literal;
   * a single computed/variable name makes this list untrustworthy, so it is
   * left empty and `supported` is `false` instead of guessing.
   */
  tools: StaticToolSummary[];
  supported: boolean;
  refusals: string[];
  notes: string[];
};

const SKIP_DIRS = new Set([".git", ".github", ".hg", ".svn"]);
const JS_EXT = [".js", ".mjs", ".cjs"];
const BUILTINS = new Set(builtinModules.flatMap((name) => [name, `node:${name}`]));
const NETWORK_MODULES = new Set([
  "http",
  "https",
  "http2",
  "net",
  "tls",
  "dgram",
  "dns",
  "undici",
  "ws",
  "node-fetch",
  "axios",
  "got",
]);
const FS_MODULES = new Set(["fs", "fs/promises"]);
const EXEC_MODULES = new Set(["child_process"]);

function bareBuiltin(specifier: string): string {
  return specifier.startsWith("node:") ? specifier.slice(5) : specifier;
}

function packageNameOf(specifier: string): string {
  const parts = specifier.split("/");
  return specifier.startsWith("@") ? parts.slice(0, 2).join("/") : parts[0];
}

export async function listPackageFiles(root: string): Promise<InspectedFile[]> {
  const files: InspectedFile[] = [];
  let totalBytes = 0;
  const walk = async (dir: string) => {
    const entries = await fs.readdir(dir, { withFileTypes: true });
    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      const abs = path.join(dir, entry.name);
      if (entry.isSymbolicLink()) {
        throw new Error(`插件包里有符号链接（${path.relative(root, abs)}），出于安全不安装。`);
      }
      if (entry.isDirectory()) {
        if (!SKIP_DIRS.has(entry.name)) {
          await walk(abs);
        }
        continue;
      }
      if (!entry.isFile()) {
        continue;
      }
      const data = await fs.readFile(abs);
      totalBytes += data.length;
      files.push({
        path: path.relative(root, abs).split(path.sep).join("/"),
        size: data.length,
        sha256: createHash("sha256").update(data).digest("hex"),
      });
      if (files.length > LIMITS.maxFiles) {
        throw new Error(`插件包文件太多：超过 ${LIMITS.maxFiles} 个。`);
      }
      if (totalBytes > LIMITS.maxBytes) {
        throw new Error(`插件包太大：超过 ${LIMITS.maxBytes / 1024 / 1024} MB。`);
      }
    }
  };
  await walk(root);
  return files;
}

type PackageJson = {
  name?: unknown;
  version?: unknown;
  description?: unknown;
  license?: unknown;
  main?: unknown;
  exports?: unknown;
  dependencies?: Record<string, unknown>;
  dsh?: { client?: unknown } & Record<string, unknown>;
};

function resolveEntryField(pkg: PackageJson): string | undefined {
  const exp = pkg.exports;
  const pick = (value: unknown): string | undefined => {
    if (typeof value === "string") {
      return value;
    }
    if (value && typeof value === "object") {
      const record = value as Record<string, unknown>;
      return pick(record.import ?? record.node ?? record.default);
    }
    return undefined;
  };
  if (typeof exp === "string") {
    return exp;
  }
  if (exp && typeof exp === "object" && "." in exp) {
    const fromExports = pick((exp as Record<string, unknown>)["."]);
    if (fromExports) {
      return fromExports;
    }
  }
  return typeof pkg.main === "string" ? pkg.main : undefined;
}

async function exists(file: string): Promise<boolean> {
  try {
    return (await fs.stat(file)).isFile();
  } catch {
    return false;
  }
}

async function resolveRelative(fromFile: string, specifier: string): Promise<string | undefined> {
  const base = path.resolve(path.dirname(fromFile), specifier);
  const candidates = [
    base,
    ...JS_EXT.map((ext) => base + ext),
    ...JS_EXT.map((ext) => path.join(base, `index${ext}`)),
  ];
  for (const candidate of candidates) {
    if (await exists(candidate)) {
      return candidate;
    }
  }
  return undefined;
}

function emptyPermissions(): Record<PermissionKind, Evidence[]> {
  return { credentials: [], filesystem: [], network: [], exec: [] };
}

function snippet(code: string, line: number): string {
  return (code.split("\n")[line - 1] ?? "").trim().slice(0, 120);
}

export async function inspectPluginPackage(root: string): Promise<PluginInspection> {
  const files = await listPackageFiles(root);
  const totalBytes = files.reduce((sum, file) => sum + file.size, 0);
  const refusals: string[] = [];
  const notes: string[] = [];
  const permissions = emptyPermissions();

  let pkg: PackageJson;
  try {
    pkg = JSON.parse(await fs.readFile(path.join(root, "package.json"), "utf8")) as PackageJson;
  } catch {
    return {
      packageName: path.basename(root),
      version: "",
      description: "",
      license: "",
      entry: "",
      files,
      totalBytes,
      requiredServices: [],
      optionalServices: [],
      hostEvents: [],
      hasClientPart: false,
      permissions,
      tools: [],
      supported: false,
      refusals: ["没有 package.json，不是 dsh 插件包。"],
      notes,
    };
  }

  const packageName = typeof pkg.name === "string" ? pkg.name : path.basename(root);
  const hasClientPart = Boolean(pkg.dsh && typeof pkg.dsh === "object" && pkg.dsh.client);
  if (hasClientPart) {
    notes.push("插件带有界面部分（dsh.client）：兼容层不加载任何界面，只加载工具。");
  }

  const entryField = resolveEntryField(pkg) ?? "index.js";
  const entryAbs = path.resolve(root, entryField);
  const entry = path.relative(root, entryAbs).split(path.sep).join("/");
  const required = new Set<string>();
  const optional = new Set<string>();
  const hostEvents = new Set<string>();
  const toolNames = new Set<string>();
  let registersTools = false;
  let toolNamesUnreliable = false;

  if (entry.startsWith("..") || path.isAbsolute(entry)) {
    refusals.push(`入口 ${entryField} 指向插件包外面。`);
  } else if (/\.(?:c|m)?tsx?$/.test(entry)) {
    refusals.push(
      `入口 ${entry} 是 TypeScript 源码，需要先编译；兼容层不会替插件编译或安装依赖（可以改装 npm 上已编译的发布包）。`,
    );
  } else if (!(await exists(entryAbs))) {
    refusals.push(`找不到入口文件 ${entry}（可能需要先编译；可以改装 npm 上已编译的发布包）。`);
  } else {
    const dependencies = Object.keys(pkg.dependencies ?? {});
    const visited = new Set<string>();
    const queue = [entryAbs];
    while (queue.length > 0) {
      const file = queue.shift()!;
      if (visited.has(file)) {
        continue;
      }
      visited.add(file);
      const rel = path.relative(root, file).split(path.sep).join("/");
      const code = stripComments(await fs.readFile(file, "utf8"));
      const evidence = (kind: PermissionKind, line: number) => {
        if (permissions[kind].length < 5) {
          permissions[kind].push({ file: rel, line, text: snippet(code, line) });
        }
      };
      for (const ref of findModuleReferences(code)) {
        const spec = ref.specifier;
        if (spec.startsWith(".") || spec.startsWith("/")) {
          const target = await resolveRelative(file, spec);
          if (!target) {
            if (ref.kind === "static") {
              refusals.push(`${rel}:${ref.line} 引用的 ${spec} 不在插件包里。`);
            }
          } else if (!path.relative(root, target).startsWith("..")) {
            if (JS_EXT.includes(path.extname(target))) {
              queue.push(target);
            }
          } else {
            refusals.push(`${rel}:${ref.line} 引用了插件包外面的文件 ${spec}。`);
          }
          continue;
        }
        if (BUILTINS.has(spec)) {
          const name = bareBuiltin(spec);
          const base = name.split("/")[0];
          if (EXEC_MODULES.has(base)) {
            evidence("exec", ref.line);
          } else if (FS_MODULES.has(name) || base === "fs") {
            evidence("filesystem", ref.line);
          } else if (NETWORK_MODULES.has(base)) {
            evidence("network", ref.line);
          }
          continue;
        }
        if ((SHIMMED_MODULES as readonly string[]).includes(spec)) {
          continue;
        }
        const pkgName = packageNameOf(spec);
        if (NETWORK_MODULES.has(pkgName)) {
          evidence("network", ref.line);
        }
        if (pkgName.startsWith("@deepseek-ai/")) {
          if (ref.kind === "static") {
            refusals.push(
              `${rel}:${ref.line} 依赖 dsh 模块 ${spec}：兼容层只提供 ${SHIMMED_MODULES.join("、")}。`,
            );
          } else {
            notes.push(`${rel}:${ref.line} 可选加载 ${spec}，兼容层没有提供，相关功能不可用。`);
          }
          continue;
        }
        const bundled = await exists(path.join(root, "node_modules", pkgName, "package.json"));
        if (bundled) {
          continue;
        }
        if (ref.kind === "static") {
          refusals.push(
            `${rel}:${ref.line} 需要第三方依赖 ${pkgName}${dependencies.includes(pkgName) ? "" : "（package.json 里也没有声明）"}：兼容层不替插件安装依赖。`,
          );
        } else {
          notes.push(
            `${rel}:${ref.line} 可选加载第三方依赖 ${pkgName}，没有安装，相关功能不可用。`,
          );
        }
      }
      for (const decl of findInjectDeclarations(code)) {
        for (const service of decl.services) {
          (decl.dynamic ? optional : required).add(service);
        }
      }
      for (const lookup of findOptionalServiceLookups(code)) {
        optional.add(lookup.service);
      }
      for (const sub of findEventSubscriptions(code)) {
        hostEvents.add(sub.event);
      }
      for (const reg of findToolRegistrations(code)) {
        registersTools = true;
        if (reg.kind === "literal" && reg.name !== null) {
          toolNames.add(reg.name);
        } else if (reg.kind === "dynamic") {
          toolNamesUnreliable = true;
          refusals.push(
            `${rel}:${reg.line} 注册的工具名字不是写死的字符串，静态检查读不出名字，出于安全不安装。`,
          );
        }
        // "absent" (no name field at all) registers fine but contributes no
        // name to the static preview list.
      }
      for (const match of code.matchAll(
        /\bfetch\s*\(|\bnew\s+WebSocket\s*\(|\bXMLHttpRequest\b/g,
      )) {
        evidence("network", lineOf(code, match.index ?? 0));
      }
      for (const match of code.matchAll(/\bprocess\.env\b/g)) {
        evidence("credentials", lineOf(code, match.index ?? 0));
      }
    }
  }

  for (const service of required) {
    if (
      isAllowedService(service) ||
      (CORDIS_BUILTIN_SERVICES as readonly string[]).includes(service)
    ) {
      continue;
    }
    refusals.push(describeRefusedService(service));
  }
  for (const event of hostEvents) {
    const category = categorizeEvent(event);
    if (category) {
      refusals.push(describeRefusedEvent(event, category));
    }
  }
  const optionalOnly = [...optional].filter(
    (service) =>
      !required.has(service) &&
      !isAllowedService(service) &&
      !(CORDIS_BUILTIN_SERVICES as readonly string[]).includes(service),
  );
  if (optionalOnly.length > 0) {
    notes.push(`插件可选使用 ${optionalOnly.join("、")}：兼容层不提供，相关功能不可用。`);
  }
  if (required.has("credentials")) {
    permissions.credentials.unshift({ file: entry, line: 0, text: "inject: credentials" });
  }
  if (required.has("fs")) {
    permissions.filesystem.unshift({ file: entry, line: 0, text: "inject: fs" });
  }
  if (required.has("web")) {
    permissions.network.unshift({ file: entry, line: 0, text: "inject: web" });
  }
  if (refusals.length === 0 && (!required.has("tools") || !registersTools)) {
    refusals.push("不是工具类插件：没有通过 ctx.tools 注册工具（界面插件、主题、挂件都不支持）。");
  }

  return {
    packageName,
    version: typeof pkg.version === "string" ? pkg.version : "",
    description: typeof pkg.description === "string" ? pkg.description : "",
    license: typeof pkg.license === "string" ? pkg.license : "",
    entry,
    files,
    totalBytes,
    requiredServices: [...required].sort(),
    optionalServices: optionalOnly.sort(),
    hostEvents: [...hostEvents].sort(),
    hasClientPart,
    permissions,
    // Only a trustworthy, complete static list is exposed; a single
    // registration whose name could not be read as a literal zeroes the
    // whole list rather than showing a partial one (refusals already
    // carries the reason and makes `supported` false for this case).
    tools: toolNamesUnreliable ? [] : [...toolNames].sort().map((name) => ({ name })),
    supported: refusals.length === 0,
    refusals: [...new Set(refusals)],
    notes: [...new Set(notes)],
  };
}

export function requiredPermissionKinds(inspection: PluginInspection): PermissionKind[] {
  return PERMISSION_KINDS.filter((kind) => inspection.permissions[kind].length > 0);
}
