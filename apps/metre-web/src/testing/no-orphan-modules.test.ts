import { describe, expect, it } from "vitest";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

// K8-3 W12：零孤儿文件静态守卫测试。
//
// 单文件、只读扫描器：从真实生产入口 `main.ts` 出发，沿着静态 import
// （`from "..."`、裸的 `import "..."`）与动态 `import(...)` 追踪可达的
// 本地 `.ts` 模块，断言 `apps/metre-web/src/` 下的每一个非测试 `.ts`
// 文件都在这个可达集合里。任何未来 PR 一旦留下新的孤儿文件（写了但没有
// 真正接进 main.ts 的调用链），这里会第一时间报红并精确列出文件路径。
//
// 设计原则：
//   - 只走相对路径 import（"./..." / "../..."），裸模块名（第三方包）不解析。
//   - 约定 `.js` 后缀的相对 import 实际指向同名 `.ts` 源文件（NodeNext 惯例）。
//   - `.css` 等非 `.ts` 资源 import 被追踪但不计入模块图（它们本身不在
//     "所有非测试 .ts 文件" 的扫描范围内）。
//   - 白名单分三类，性质不同，不混在一起：
//     1) `KNOWN_TEST_ONLY_INFRA`：纯测试基建（E2E 场景运行时的宿主辅助），
//        依据设计只会被 `*.test.ts` 引用，从不接入 main.ts 的生产调用链——
//        这不是放宽检查范围，而是让红线精确对准"真实生产代码孤儿"这一
//        意图（与 app-hygiene-ratchet.test.ts 的品牌词白名单同一处理方式）。
//     2) `KNOWN_DEFERRED_PENDING_UI_ENTRY`：本次 K8-3 W12 核查过的组件，
//        纯函数+测试齐全、后端数据也具备，但缺一个用户手势触发的真实
//        入口（顶栏/设置面板里没有现成挂载点，硬加会是编造按钮），今天
//        明确决定暂不接线，留到有权限入口的后续 PR。
//     3) `KNOWN_OUT_OF_SCOPE_LEGACY_ORPHANS`：本次 W12 任务开始前就已存在
//        的孤儿文件，是其他并行分支留下的半成品功能，不在本次"控制器清理
//        + 6 个具名组件接线"的范围内，按协调者指示本次不碰，标记待后续
//        专项清理核实（接线还是删除）。

const herePath = dirname(fileURLToPath(import.meta.url));
const srcRoot = resolve(herePath, "..");
const mainEntry = join(srcRoot, "main.ts");

const KNOWN_TEST_ONLY_INFRA = ["testing/e2e-harness.ts"];

const KNOWN_DEFERRED_PENDING_UI_ENTRY = [
  // 浏览器桌面通知 API 桥接：notification-store.ts 的三类触发信号已在
  // main.ts 接好（见 notification-triggers.ts），但请求通知权限必须是
  // 一次用户手势，而顶栏/设置面板目前没有"开启桌面通知"这个入口。
  "components/notifications/desktop-notify-bridge.ts",
];

const KNOWN_OUT_OF_SCOPE_LEGACY_ORPHANS = [
  "components/assist/metre-scroll-anchor-view.ts",
  "components/assist/scroll-anchor.ts",
  "components/context-menu/action-menu-state.ts",
  "components/context-menu/metre-action-menu.ts",
  "components/ensemble/metre-board-controls.ts",
  "components/ensemble/metre-measures-patches-card.ts",
  "components/ensemble/metre-program-card.ts",
  "components/ensemble/metre-tuning-rehearsal-card.ts",
  "components/ensemble/metre-waiting-card.ts",
  "components/export/index.ts",
  "components/memory-editor/memory-editor-state.ts",
  "components/model-selector/metre-model-selector.ts",
  "components/model-selector/model-selector-state.ts",
  "components/panes/all-sessions-store.ts",
  "components/panes/metre-split-layout.ts",
  "components/panes/score-store.ts",
  "components/pin-bar/metre-pin-bar.ts",
  "components/pin-bar/pin-bar-store.ts",
  "components/search/in-page-search.ts",
  "components/search/index.ts",
  "components/session-meta/index.ts",
  "components/session-tree/metre-session-tree.ts",
  "components/session-tree/parent-return-guard.ts",
  "components/session-tree/session-tree-badges.ts",
  "components/session-tree/session-tree-keyboard-nav.ts",
  "components/shortcuts-help/shortcuts-help-controller.ts",
  "components/topbar/index.ts",
  "components/workbench/index.ts",
  "components/workbench/workbench-shortcut-guard.ts",
  "controllers/board-actions-controller.ts",
  "controllers/compare-live-controller.ts",
  "controllers/diff-workbench-bridge.ts",
  "controllers/memory-editor-bridge.ts",
  "controllers/recap-telemetry-loader.ts",
  "controllers/sidebar-management-bridge.ts",
];

const KNOWN_ORPHANS = [
  ...KNOWN_TEST_ONLY_INFRA,
  ...KNOWN_DEFERRED_PENDING_UI_ENTRY,
  ...KNOWN_OUT_OF_SCOPE_LEGACY_ORPHANS,
];

function walk(dir, out = []) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      walk(full, out);
    } else if (entry.isFile() && full.endsWith(".ts")) {
      out.push(full);
    }
  }
  return out;
}

function relPath(absPath) {
  return absPath.slice(srcRoot.length + 1).replace(/\\/g, "/");
}

function stripTsComments(ts) {
  return ts.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");
}

function extractImportSpecifiers(body) {
  const specifiers = [];
  const patterns = [
    /(?:import|export)[^'";]*?from\s+["']([^"']+)["']/g,
    /\bimport\s+["']([^"']+)["']\s*;/g,
    /\bimport\(\s*["']([^"']+)["']\s*\)/g,
  ];
  for (const pattern of patterns) {
    let match;
    while ((match = pattern.exec(body)) !== null) {
      specifiers.push(match[1]);
    }
  }
  return specifiers;
}

function resolveLocalModule(fromFile, importPath) {
  if (!importPath.startsWith(".")) {
    return null; // 裸模块名（第三方包），不在本仓库模块图范围内。
  }
  const abs = resolve(dirname(fromFile), importPath);
  if (abs.endsWith(".js")) {
    const tsPath = `${abs.slice(0, -3)}.ts`;
    return existsSync(tsPath) ? tsPath : null;
  }
  if (abs.endsWith(".css") || abs.endsWith(".json")) {
    return null; // 非 .ts 资源，不计入模块图。
  }
  if (existsSync(`${abs}.ts`)) {
    return `${abs}.ts`;
  }
  if (existsSync(abs) && abs.endsWith(".ts")) {
    return abs;
  }
  const indexTs = join(abs, "index.ts");
  return existsSync(indexTs) ? indexTs : null;
}

function computeReachableFromMain() {
  const visited = new Set([mainEntry]);
  const queue = [mainEntry];
  while (queue.length > 0) {
    const current = queue.shift();
    const body = stripTsComments(readFileSync(current, "utf8"));
    for (const specifier of extractImportSpecifiers(body)) {
      const resolved = resolveLocalModule(current, specifier);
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

describe("no-orphan-modules scan coverage is not vacuous", () => {
  it("found a substantial number of non-test .ts files to scan", () => {
    expect(nonTestTsFiles.length).toBeGreaterThan(50);
  });

  it("main.ts's own import graph reaches more than just itself", () => {
    expect(reachableFromMain.size).toBeGreaterThan(10);
  });
});

describe("zero orphan modules: every non-test .ts file is reachable from main.ts", () => {
  it("has no non-test .ts file outside main.ts's import graph and the known-orphan whitelist", () => {
    const whitelist = new Set(KNOWN_ORPHANS);
    const offenders = nonTestTsFiles
      .filter((f) => f !== mainEntry)
      .filter((f) => !reachableFromMain.has(f))
      .map((f) => relPath(f))
      .filter((rel) => !whitelist.has(rel));
    expect(offenders).toEqual([]);
  });

  function findStaleEntries(entries) {
    return entries.filter((rel) => {
      const abs = join(srcRoot, rel);
      if (!existsSync(abs)) {
        return true; // 文件已不存在，白名单条目应删除。
      }
      return reachableFromMain.has(abs); // 现在可达了，白名单条目应删除。
    });
  }

  it("the test-only-infra whitelist contains no stale entries (every entry still exists and is still unreachable from main.ts)", () => {
    expect(findStaleEntries(KNOWN_TEST_ONLY_INFRA)).toEqual([]);
  });

  it("the deferred-pending-UI-entry whitelist contains no stale entries (flags the moment desktop-notify-bridge gets a real permission-request entry point and gets wired in)", () => {
    expect(findStaleEntries(KNOWN_DEFERRED_PENDING_UI_ENTRY)).toEqual([]);
  });

  it("the out-of-scope legacy orphan whitelist contains no stale entries (flags the moment any of these gets wired in or deleted by its own follow-up PR)", () => {
    expect(findStaleEntries(KNOWN_OUT_OF_SCOPE_LEGACY_ORPHANS)).toEqual([]);
  });
});
