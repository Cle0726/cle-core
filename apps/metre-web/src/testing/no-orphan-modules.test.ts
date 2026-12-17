import { existsSync, readFileSync, readdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

// K8-3 apps/metre-web 零新孤儿模块静态守卫（与 ui/src/testing/no-orphan-modules.test.ts 对齐）。
//
// 从生产入口 apps/metre-web/src/main.ts 出发，沿静态 import / re-export / 裸 import / 动态 import()
// 追踪所有可达本地 .ts 模块，断言每个非测试非声明 .ts 文件要么可达、要么在下方白名单内。
// 新增未接线孤儿立即报红；白名单内既有未接线模块按 #805(c) 口径，接线后只打印陈旧提示、
// 不阻塞后续并行接线 PR。

const herePath = dirname(fileURLToPath(import.meta.url));
const srcRoot = resolve(herePath, "..");
const mainEntry = join(srcRoot, "main.ts");

type UnwiredEntry = readonly [path: string, category: string, note: string];

// 测试专用基建：设计上只被测试套件引用，不属于生产接线遗漏；若变陈旧则报错。
const KNOWN_TEST_ONLY_INFRA: readonly UnwiredEntry[] = [
  ["testing/e2e-harness.ts", "test-infra", "仅被端到端测试脚本引用（非 main.ts 生产链）"],
];

// 既有已合入但尚未接入 main.ts / metre-app.ts 的独立 K8-3 切片与桶文件（后续按批次接入）。
const KNOWN_LEGACY_UNWIRED: readonly UnwiredEntry[] = [
  ["components/assist/metre-scroll-anchor-view.ts", "K8-3 assist", "滚动锚点 Lit 视图，待接入主时间线"],
  ["components/assist/metre-side-ask-card.ts", "K8-3 assist", "旁问结果卡片 Lit 视图，待接入主舞台"],
  ["components/assist/scroll-anchor.ts", "K8-3 assist", "滚动锚点纯逻辑，仅被 metre-scroll-anchor-view 引用"],
  ["components/assist/side-ask-store.ts", "K8-3 assist", "旁问结果状态存储，仅被 metre-side-ask-card 引用"],
  ["components/context-menu/action-menu-state.ts", "K8-3 context-menu", "消息/会话右键菜单状态机，仅被 metre-action-menu 引用"],
  ["components/context-menu/metre-action-menu.ts", "K8-3 context-menu", "消息/会话操作菜单 Lit 视图，待接入主壳"],
  ["components/export/index.ts", "K8-3 barrel", "export 目录桶文件（主壳直接引用子模块）"],
  ["components/history/metre-version-switcher.ts", "K8-3 history", "轮次历史版本切换条 Lit 视图，待接入时间线"],
  ["components/model-selector/metre-model-selector.ts", "K8-3 model-selector", "独立模型选择器 Lit 视图，待接入引擎菜单"],
  ["components/model-selector/model-selector-state.ts", "K8-3 model-selector", "模型选择器状态机，仅被 metre-model-selector 引用"],
  ["components/notifications/desktop-notify-bridge.ts", "K8-3 notifications", "桌面系统通知纯 DI 桥，待接入主壳通知链路"],
  ["components/onboarding/capability-bar.ts", "K8-3 onboarding", "首次进入能力条纯数据，仅被 onboarding 簇引用"],
  ["components/onboarding/index.ts", "K8-3 barrel", "onboarding 目录桶文件"],
  ["components/onboarding/metre-onboarding-card.ts", "K8-3 onboarding", "首次进入引导卡 Lit 视图，待接入空态舞台"],
  ["components/onboarding/onboarding-prefs.ts", "K8-3 onboarding", "引导卡偏好持久化，仅被 onboarding 簇引用"],
  ["components/onboarding/prompt-chips.ts", "K8-3 onboarding", "引导卡快捷提示词，仅被 onboarding 簇引用"],
  ["components/panes/metre-split-layout.ts", "K8-3 panes", "早期分栏壳组件（主壳当前使用 metre-live-layout）"],
  ["components/panes/score-store.ts", "K8-4 panes", "总谱视图纯投影（主壳当前走 board-controller 投影）"],
  ["components/pin-bar/metre-pin-bar.ts", "K8-3 pin-bar", "置顶消息条 Lit 视图，待接入主舞台"],
  ["components/pin-bar/pin-bar-store.ts", "K8-3 pin-bar", "置顶消息状态存储，仅被 metre-pin-bar 引用"],
  ["components/search/index.ts", "K8-3 barrel", "search 目录桶文件（主壳直接引用子模块）"],
  ["components/session-meta/index.ts", "K8-3 barrel", "session-meta 目录桶文件（主壳直接引用子模块）"],
  ["components/session-tree/metre-session-tree.ts", "K8-3 session-tree", "独立嵌套会话树视图（主壳当前经 metre-sidebar-panel 渲染）"],
  ["components/session-tree/parent-return-guard.ts", "K8-3 session-tree", "子会话返回父会话守卫，仅被 session-tree 簇引用"],
  ["components/session-tree/session-tree-badges.ts", "K8-3 session-tree", "会话树角标汇总，仅被 metre-session-tree 引用"],
  ["components/session-tree/session-tree-keyboard-nav.ts", "K8-3 session-tree", "会话树键盘导航，仅被 metre-session-tree 引用"],
  ["components/shortcuts-help/shortcuts-help-controller.ts", "K8-3 shortcuts-help", "快捷键帮助开关仲裁控制器，待接入主壳"],
  ["components/topbar/index.ts", "K8-3 barrel", "topbar 目录桶文件（主壳直接引用子模块）"],
  ["components/workbench/index.ts", "K8-3 barrel", "workbench 目录桶文件（主壳直接引用子模块）"],
  ["components/workbench/workbench-shortcut-guard.ts", "K8-3 workbench", "工作台第 4 层快捷键守卫，待接入 ShortcutRouter"],
  ["controllers/built-in-model-catalog.ts", "K8-3 controllers", "内置引擎模型目录纯函数，待接入引擎菜单"],
  ["controllers/composer-controller.ts", "K8-3 controllers", "输入框装配控制器（主壳当前使用 composer-live-wiring）"],
  ["controllers/message-controller.ts", "K8-3 controllers", "消息列表装配编排控制器，待接入主壳"],
  ["controllers/runtime-controller.ts", "K8-3 controllers", "运行时装配编排控制器（主壳当前使用 live-shell-facade）"],
  ["controllers/shell-controller.ts", "K8-3 controllers", "壳层 UI 装配控制器，待接入主壳"],
  ["controllers/sidebar-controller.ts", "K8-3 controllers", "侧栏装配控制器（主壳当前使用 sidebar-management-bridge）"],
  ["state/app-view-model.ts", "K8-3 state", "顶层不可变视图模型投影，待接入主壳"],
  ["state/turn-version-store.ts", "K8-3 state", "单轮多版本历史状态机，仅被 history/message-controller 引用"],
];

const KNOWN_UNWIRED: readonly UnwiredEntry[] = [...KNOWN_TEST_ONLY_INFRA, ...KNOWN_LEGACY_UNWIRED];

function walk(dir: string, out: string[] = []): string[] {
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

function relPath(absPath: string): string {
  return absPath.slice(srcRoot.length + 1).replace(/\\/g, "/");
}

function stripTsComments(source: string): string {
  return source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");
}

function extractImportSpecifiers(source: string): string[] {
  const specs: string[] = [];
  const patterns = [
    /\b(?:import|export)\s+(?:type\s+)?[\s\S]*?\bfrom\s*["']([^"']+)["']/gu,
    /\bimport\s*["']([^"']+)["']/gu,
    /\bimport\s*\(\s*["']([^"']+)["']\s*\)/gu,
  ];
  for (const re of patterns) {
    for (const match of source.matchAll(re)) {
      if (match[1]) {
        specs.push(match[1]);
      }
    }
  }
  return specs;
}

function resolveLocalModule(fromFile: string, specifier: string): string | null {
  if (!specifier.startsWith(".")) {
    return null;
  }
  const clean = specifier.split("?")[0] ?? specifier;
  const base = resolve(dirname(fromFile), clean);
  const candidates = clean.endsWith(".js")
    ? [base.slice(0, -3) + ".ts", base]
    : [base, `${base}.ts`, join(base, "index.ts")];
  for (const candidate of candidates) {
    if (existsSync(candidate) && candidate.endsWith(".ts") && !candidate.endsWith(".d.ts")) {
      return candidate;
    }
  }
  return null;
}

function computeReachableFromMain(): Set<string> {
  const visited = new Set<string>([mainEntry]);
  const queue = [mainEntry];
  while (queue.length > 0) {
    const current = queue.shift() as string;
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
const nonTestTsFiles = allTsFiles.filter(
  (file) => !file.endsWith(".test.ts") && !file.endsWith(".d.ts"),
);
const reachableFromMain = computeReachableFromMain();

describe("metre-web no-orphan-modules scan coverage is not vacuous", () => {
  it("discovers a substantial set of production TypeScript modules", () => {
    expect(nonTestTsFiles.length).toBeGreaterThan(100);
  });

  it("reaches the live shell graph from main.ts", () => {
    expect(reachableFromMain.size).toBeGreaterThan(100);
    expect([...reachableFromMain].filter((file) => file.endsWith(".test.ts"))).toEqual([]);
  });
});

describe("metre-web zero new orphan modules: every production .ts file is reachable from main.ts or whitelisted", () => {
  it("has no new unwired .ts file outside main.ts's import graph and the known-unwired whitelist", () => {
    const whitelist = new Set(KNOWN_UNWIRED.map(([entryPath]) => entryPath));
    const offenders = nonTestTsFiles
      .filter((file) => file !== mainEntry)
      .filter((file) => !reachableFromMain.has(file))
      .map((file) => relPath(file))
      .filter((rel) => !whitelist.has(rel));
    expect(offenders).toEqual([]);
  });

  function findStaleEntries(entries: readonly UnwiredEntry[]): string[] {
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

  it("reports stale legacy unwired entries without blocking parallel K8-3 wiring PRs", () => {
    const stale = findStaleEntries(KNOWN_LEGACY_UNWIRED);
    if (stale.length > 0) {
      console.warn(
        `[metre-web no-orphan-modules] ${stale.length} stale legacy entries (now wired or removed):\n${stale.join("\n")}`,
      );
    }
    expect(Array.isArray(stale)).toBe(true);
  });

  it("documents category and note for every whitelist entry with no duplicates", () => {
    const seen = new Set<string>();
    for (const [entryPath, category, note] of KNOWN_UNWIRED) {
      expect(seen.has(entryPath), entryPath).toBe(false);
      seen.add(entryPath);
      expect(category.trim(), entryPath).not.toBe("");
      expect(note.trim(), entryPath).not.toBe("");
    }
  });
});
