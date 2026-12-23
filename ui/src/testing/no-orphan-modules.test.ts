import { existsSync, readFileSync, readdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

// N5: ui/src 零孤儿文件静态守卫（对照 apps/metre-web/src/testing/no-orphan-modules.test.ts）。
//
// 从真实生产入口 main.ts 出发，沿静态 import / 裸 import / 动态 import() 追踪可达的
// 本地 .ts 模块，断言 ui/src 下每个非测试 .ts 文件要么可达、要么在下方白名单里。
// 新增孤儿会报红并列出路径；白名单条目一旦被接线或删除也会报红（防陈旧）。
//
// 白名单条目 = [相对 ui/src 的路径, 对应的 laolao 注入, 谁在接/当前引用状况]。
// 本单只做护栏+普查，不接线。接线时：把模块接进 main.ts 调用链，并删除对应白名单条目。

const herePath = dirname(fileURLToPath(import.meta.url));
const srcRoot = resolve(herePath, "..");
const mainEntry = join(srcRoot, "main.ts");

type OrphanEntry = readonly [path: string, laolaoInjection: string, wiredBy: string];

// 测试基建 / 构建别名：设计上只被测试或构建配置引用，不属于「待接线」。
const KNOWN_TEST_ONLY_INFRA: readonly OrphanEntry[] = [
  [
    "lib/browser-redact.ts",
    "源码未标注注入名(待协调者确认)",
    "vitest/vite 别名引用(非 main.ts 链)",
  ],
  ["pages/community-plugins/fixtures.ts", "源码未标注注入名(待协调者确认)", "仅测试引用(测试基建)"],
  ["test-helpers/chat-model.ts", "源码未标注注入名(待协调者确认)", "仅测试引用(测试基建)"],
  ["test-helpers/control-ui-e2e.ts", "源码未标注注入名(待协调者确认)", "仅测试引用(测试基建)"],
  ["test-helpers/custom-theme.ts", "源码未标注注入名(待协调者确认)", "仅测试引用(测试基建)"],
  ["test-helpers/lit-warnings.setup.ts", "源码未标注注入名(待协调者确认)", "仅测试引用(测试基建)"],
  ["test-helpers/load-styles.ts", "源码未标注注入名(待协调者确认)", "仅测试引用(测试基建)"],
  ["test-helpers/modal-dialog.ts", "源码未标注注入名(待协调者确认)", "仅测试引用(测试基建)"],
  ["test-helpers/restore-history.ts", "源码未标注注入名(待协调者确认)", "仅测试引用(测试基建)"],
  ["test-helpers/storage.ts", "源码未标注注入名(待协调者确认)", "仅测试引用(测试基建)"],
];

// 待接线的遗留孤儿：旧版 laolao 注入已移植成 TS 模块但尚未接进 main.ts。
const KNOWN_LEGACY_ORPHANS: readonly OrphanEntry[] = [];

const KNOWN_ORPHANS: readonly OrphanEntry[] = [...KNOWN_TEST_ONLY_INFRA, ...KNOWN_LEGACY_ORPHANS];

function walk(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      walk(full, out);
    } else if (entry.isFile() && full.endsWith(".ts") && !full.endsWith(".d.ts")) {
      out.push(full);
    }
  }
  return out;
}

function relPath(absPath: string): string {
  return absPath.slice(srcRoot.length + 1).replace(/\\/g, "/");
}

function stripTsComments(ts: string): string {
  return ts.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");
}

function extractImportSpecifiers(body: string): string[] {
  const specifiers: string[] = [];
  const patterns = [
    /(?:import|export)[^'";]*?from\s+["']([^"']+)["']/g,
    /\bimport\s+["']([^"']+)["']\s*;/g,
    /\bimport\(\s*["']([^"']+)["']\s*\)/g,
  ];
  for (const pattern of patterns) {
    let match: RegExpExecArray | null;
    while ((match = pattern.exec(body)) !== null) {
      specifiers.push(match[1]);
    }
  }
  return specifiers;
}

function resolveLocalModule(fromFile: string, importPath: string): string | null {
  if (!importPath.startsWith(".")) {
    return null;
  }
  const abs = resolve(dirname(fromFile), importPath);
  const candidates = [abs.replace(/\.js$/, ".ts"), `${abs}.ts`, join(abs, "index.ts"), abs];
  for (const candidate of candidates) {
    if (candidate.endsWith(".ts") && existsSync(candidate)) {
      return candidate;
    }
  }
  return null;
}

// Vite `import.meta.glob(...)`: boot/registry.ts auto-registers boot/<NNN>-*.ts this
// way. Read from the raw source, because patterns such as "!./*.test.ts" contain "/*",
// which stripTsComments would take for the start of a block comment.
function globToRegExp(pattern: string): RegExp {
  let source = "";
  for (let i = 0; i < pattern.length; i += 1) {
    const ch = pattern[i];
    if (ch === "*") {
      source += "[^/]*";
    } else if (ch === "[") {
      const end = pattern.indexOf("]", i);
      source += pattern.slice(i, end + 1);
      i = end;
    } else {
      source += ch.replace(/[.+?^${}()|\\]/g, "\\$&");
    }
  }
  return new RegExp(`^${source}$`, "u");
}

function extractGlobImports(fromFile: string, raw: string): string[] {
  const found: string[] = [];
  const call = /import\.meta\.glob(?:<[^>]*>)?\(\s*(\[[\s\S]*?\]|"[^"]*")\s*[,)]/g;
  let match: RegExpExecArray | null;
  while ((match = call.exec(raw)) !== null) {
    const parsed = JSON.parse(match[1]) as string | string[];
    const patterns = Array.isArray(parsed) ? parsed : [parsed];
    const exclude = patterns.filter((p) => p.startsWith("!")).map((p) => globToRegExp(p.slice(1)));
    for (const pattern of patterns.filter((p) => !p.startsWith("!"))) {
      const slash = pattern.lastIndexOf("/");
      const dirPart = pattern.slice(0, slash);
      const dir = resolve(dirname(fromFile), dirPart);
      const base = globToRegExp(pattern.slice(slash + 1));
      if (existsSync(dir)) {
        for (const name of readdirSync(dir)) {
          const rel = `${dirPart}/${name}`;
          if (name.endsWith(".ts") && base.test(name) && !exclude.some((re) => re.test(rel))) {
            found.push(join(dir, name));
          }
        }
      }
    }
  }
  return found;
}

function computeReachableFromMain(): Set<string> {
  const visited = new Set<string>([mainEntry]);
  const queue = [mainEntry];
  while (queue.length > 0) {
    const current = queue.shift() as string;
    const raw = readFileSync(current, "utf8");
    const body = stripTsComments(raw);
    const targets = [
      ...extractImportSpecifiers(body).map((specifier) => resolveLocalModule(current, specifier)),
      ...extractGlobImports(current, raw),
    ];
    for (const resolved of targets) {
      if (resolved && !visited.has(resolved)) {
        visited.add(resolved);
        queue.push(resolved);
      }
    }
  }
  return visited;
}

const allTsFiles = walk(srcRoot);
const nonTestTsFiles = allTsFiles.filter((f) => !f.endsWith(".test.ts"));
const reachableFromMain = computeReachableFromMain();

describe("ui no-orphan-modules scan coverage is not vacuous", () => {
  it("found a substantial number of non-test .ts files to scan", () => {
    expect(nonTestTsFiles.length).toBeGreaterThan(100);
  });

  it("main.ts's own import graph reaches more than just itself", () => {
    expect(reachableFromMain.size).toBeGreaterThan(10);
  });

  it("follows import.meta.glob in boot/registry.ts: boot steps reachable, tests excluded", () => {
    const bootDir = join(srcRoot, "boot");
    const steps = existsSync(bootDir)
      ? readdirSync(bootDir).filter((f) => /^\d+-.+\.ts$/u.test(f) && !f.endsWith(".test.ts"))
      : [];
    expect(steps.length).toBeGreaterThan(0);
    for (const f of steps) {
      expect(reachableFromMain.has(join(bootDir, f)), f).toBe(true);
    }
    expect([...reachableFromMain].filter((f) => f.endsWith(".test.ts"))).toEqual([]);
  });
});

describe("ui zero new orphan modules: every non-test .ts file is reachable from main.ts or whitelisted", () => {
  it("has no non-test .ts file outside main.ts's import graph and the known-orphan whitelist", () => {
    const whitelist = new Set(KNOWN_ORPHANS.map(([p]) => p));
    const offenders = nonTestTsFiles
      .filter((f) => f !== mainEntry)
      .filter((f) => !reachableFromMain.has(f))
      .map((f) => relPath(f))
      .filter((rel) => !whitelist.has(rel));
    expect(offenders).toEqual([]);
  });

  function findStaleEntries(entries: readonly OrphanEntry[]): string[] {
    return entries
      .map(([rel]) => rel)
      .filter((rel) => {
        const abs = join(srcRoot, rel);
        return !existsSync(abs) || reachableFromMain.has(abs);
      });
  }

  it("the test-only-infra whitelist has no stale entries", () => {
    expect(findStaleEntries(KNOWN_TEST_ONLY_INFRA)).toEqual([]);
  });

  it("retires legacy exceptions as soon as their modules are wired or removed", () => {
    expect(findStaleEntries(KNOWN_LEGACY_ORPHANS)).toEqual([]);
  });

  it("every whitelist entry documents its laolao injection and who wires it", () => {
    for (const [path, injection, wiredBy] of KNOWN_ORPHANS) {
      expect(injection.trim(), path).not.toBe("");
      expect(wiredBy.trim(), path).not.toBe("");
    }
  });
});
