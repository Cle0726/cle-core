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
  ["test-helpers/storage.ts", "源码未标注注入名(待协调者确认)", "仅测试引用(测试基建)"],
];

// 待接线的遗留孤儿：旧版 laolao 注入已移植成 TS 模块但尚未接进 main.ts。
const KNOWN_LEGACY_ORPHANS: readonly OrphanEntry[] = [
  [
    "lib/agents-bridge-availability/index.ts",
    "K8-2 agents-bridge 可用性(头注未标 laolao 注入名)",
    "无任何引用(桶文件/孤立)",
  ],
  [
    "lib/capabilities-cron/index.ts",
    "未能从源码确认(疑似 laolao-capabilities.js 同族)",
    "无任何引用(桶文件/孤立)",
  ],
  [
    "lib/classic-shell/index.ts",
    "laolao-classic-shell.js (同目录推断,源码未逐文件标注)",
    "无任何引用(桶文件/孤立)",
  ],
  [
    "lib/cle-signature/index.ts",
    "laolao-splash-metre / laolao-cle-stage(源码内提及)",
    "无生产引用,仅 1 个测试引用",
  ],
  ["lib/compaction-glyph/index.ts", "laolao-compaction-glyph.js", "无任何引用(桶文件/孤立)"],
  [
    "lib/companion/index.ts",
    "laolao-buddy-rig.js (同目录推断,源码未逐文件标注)",
    "无生产引用,仅 1 个测试引用",
  ],
  [
    "lib/composer-extensions/index.ts",
    "桶文件:汇总 bang/dock/history/live-voice/queue-steer/tray/web-gpt-collab",
    "无任何引用(桶文件/孤立)",
  ],
  ["lib/connectors/index.ts", "laolao-capabilities.js", "无生产引用,仅 1 个测试引用"],
  ["lib/crew/index.ts", "laolao-crew.js", "无任何引用(桶文件/孤立)"],
  [
    "lib/desensitize/index.ts",
    "laolao-desensitize.js (同目录推断,源码未逐文件标注)",
    "无任何引用(桶文件/孤立)",
  ],
  [
    "lib/learning-suite/index.ts",
    "laolao-learning-devices-engine.js (同目录推断,源码未逐文件标注)",
    "无生产引用,仅 1 个测试引用",
  ],
  ["lib/markdown-preview/index.ts", "laolao-markdown-preview.js", "无任何引用(桶文件/孤立)"],
  ["lib/metre-backdrop/index.ts", "laolao-startup-home(源码内提及)", "无任何引用(桶文件/孤立)"],
  [
    "lib/metre-brand/index.ts",
    "laolao-metre-brand.js (同目录推断,源码未逐文件标注)",
    "无任何引用(桶文件/孤立)",
  ],
  [
    "lib/metre-cite/index.ts",
    "laolao-metre-cite.js + laolao-session-tools.js (同目录推断,源码未逐文件标注)",
    "无任何引用(桶文件/孤立)",
  ],
  [
    "lib/metre-cmdout/index.ts",
    "laolao-metre-cmdout.js (同目录推断,源码未逐文件标注)",
    "无任何引用(桶文件/孤立)",
  ],
  [
    "lib/metre-engine-upstream/index.ts",
    "laolao-metre-engine-upstream.js + laolao-metre-engine.js + laolao-model-name-util.js (同目录推断,源码未逐文件标注)",
    "无任何引用(桶文件/孤立)",
  ],
  ["lib/metre-fav/index.ts", "laolao-metre-fav.js", "无任何引用(桶文件/孤立)"],
  ["lib/metre-find/index.ts", "laolao-metre-find", "无任何引用(桶文件/孤立)"],
  [
    "lib/metre-home/index.ts",
    "laolao-metre-prompts.js (同目录推断,源码未逐文件标注)",
    "无任何引用(桶文件/孤立)",
  ],
  ["lib/metre-keymap/index.ts", "源码未标注注入名(待协调者确认)", "无任何引用(桶文件/孤立)"],
  ["lib/metre-library/index.ts", "源码未标注注入名(待协调者确认)", "无任何引用(桶文件/孤立)"],
  [
    "lib/metre-list/index.ts",
    "laolao-metre-list.js (同目录推断,源码未逐文件标注)",
    "无任何引用(桶文件/孤立)",
  ],
  [
    "lib/metre-lock/index.ts",
    "laolao-metre-lock.js + laolao-metre-perm.js + laolao-metre-allow.js (同目录推断,源码未逐文件标注)",
    "无任何引用(桶文件/孤立)",
  ],
  ["lib/metre-minimap/index.ts", "laolao-startup-home(源码内提及)", "无任何引用(桶文件/孤立)"],
  [
    "lib/metre-notify/index.ts",
    "laolao-run-notify.js + laolao-metre-list.js + laolao-session-list.js + laolao-metre-workspace.js (同目录推断,源码未逐文件标注)",
    "无任何引用(桶文件/孤立)",
  ],
  [
    "lib/metre-outputs/index.ts",
    "laolao-metre-outputs.js (同目录推断,源码未逐文件标注)",
    "无任何引用(桶文件/孤立)",
  ],
  [
    "lib/metre-peek/index.ts",
    "laolao-metre-peek.js (同目录推断,源码未逐文件标注)",
    "无任何引用(桶文件/孤立)",
  ],
  ["lib/metre-pr/index.ts", "源码未标注注入名(待协调者确认)", "无任何引用(桶文件/孤立)"],
  [
    "lib/metre-prefs/index.ts",
    "laolao-user-settings / laolao-metre-suggest.js(源码内提及)",
    "无任何引用(桶文件/孤立)",
  ],
  ["lib/metre-prompts/index.ts", "源码未标注注入名(待协调者确认)", "无任何引用(桶文件/孤立)"],
  [
    "lib/metre-read/index.ts",
    "laolao-metre-read.js (同目录推断,源码未逐文件标注)",
    "无任何引用(桶文件/孤立)",
  ],
  ["lib/metre-ship/index.ts", "源码未标注注入名(待协调者确认)", "无任何引用(桶文件/孤立)"],
  [
    "lib/metre-skin/index.ts",
    "laolao-metre-skin.js (同目录推断,源码未逐文件标注)",
    "无任何引用(桶文件/孤立)",
  ],
  [
    "lib/metre-stagefx/index.ts",
    "laolao-metre-stagefx.js + laolao-metre-home.js + laolao-metre-backdrop.js (同目录推断,源码未逐文件标注)",
    "无任何引用(桶文件/孤立)",
  ],
  ["lib/metre-suggest/index.ts", "源码未标注注入名(待协调者确认)", "无任何引用(桶文件/孤立)"],
  ["lib/metre-tasks/index.ts", "源码未标注注入名(待协调者确认)", "无任何引用(桶文件/孤立)"],
  ["lib/metre-thumbs/index.ts", "源码未标注注入名(待协调者确认)", "无任何引用(桶文件/孤立)"],
  ["lib/metre-transition/index.ts", "laolao-metre-transition", "无任何引用(桶文件/孤立)"],
  [
    "lib/metre-usage/index.ts",
    "laolao-metre-usage.js + laolao-metre-usage.js (同目录推断,源码未逐文件标注)",
    "无任何引用(桶文件/孤立)",
  ],
  [
    "lib/metre-workspace/index.ts",
    "laolao-session-manager / laolao-session-controls(源码内提及)",
    "无任何引用(桶文件/孤立)",
  ],
  ["lib/rich-chart/index.ts", "源码未标注注入名(待协调者确认)", "无任何引用(桶文件/孤立)"],
  [
    "lib/side-layout/index.ts",
    "laolao-classic-more / laolao-classic-shell(源码内提及)",
    "无任何引用(桶文件/孤立)",
  ],
  [
    "lib/sidebar-autohide/index.ts",
    "laolao-workspace-split / laolao-workspace-dock(源码内提及)",
    "无任何引用(桶文件/孤立)",
  ],
  ["lib/skin/index.ts", "laolao-wallpaper (K6-27)", "无任何引用(桶文件/孤立)"],
  [
    "lib/splash-recap/index.ts",
    "laolao-recap.js (同目录推断,源码未逐文件标注)",
    "无生产引用,仅 1 个测试引用",
  ],
  [
    "lib/study-desk-views/index.ts",
    "laolao-study-desk-drill.js (同目录推断,源码未逐文件标注)",
    "无生产引用,仅 1 个测试引用",
  ],
  [
    "lib/study-game/index.ts",
    "laolao-game-form-stage.js (同目录推断,源码未逐文件标注)",
    "无生产引用,仅 1 个测试引用",
  ],
  [
    "lib/study-game-modes/index.ts",
    "laolao-game-battle.js (同目录推断,源码未逐文件标注)",
    "无生产引用,仅 1 个测试引用",
  ],
  ["lib/thread-events/index.ts", "源码未标注注入名(待协调者确认)", "无任何引用(桶文件/孤立)"],
  ["lib/usage-capsule/index.ts", "laolao-usage / laolao-stats.js", "无任何引用(桶文件/孤立)"],
  [
    "lib/workbench/index.ts",
    "laolao-workbench-code.js (同目录推断,源码未逐文件标注)",
    "无任何引用(桶文件/孤立)",
  ],
];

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
