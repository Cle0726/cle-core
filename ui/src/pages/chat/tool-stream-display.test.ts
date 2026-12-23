import { describe, expect, it } from "vitest";
import {
  classifyToolLabel,
  resolveToolRowKind,
  shouldShowToolLiveBadge,
  summarizeToolKinds,
  TOOL_KIND_LABELS,
  TOOL_KIND_RULES,
  type ToolKindInfo,
} from "./tool-stream-display.ts";

const PLAN_2_8_KINDS = [
  "create",
  "write",
  "delete",
  "move",
  "install",
  "build",
  "git",
  "download",
  "view",
  "shot",
  "dispatch",
  "wait",
  "review",
  "manage",
  "models",
  "memory",
] as const;

function kinds(labels: readonly string[]): ToolKindInfo[] {
  return labels.map((label) => classifyToolLabel(label));
}

describe("TOOL_KIND_LABELS", () => {
  it("lists exactly the 16 PLAN 2.8 sub-kinds in table order", () => {
    expect(Object.keys(TOOL_KIND_LABELS)).toEqual([...PLAN_2_8_KINDS]);
  });

  it("maps every kind to a non-empty short name", () => {
    for (const kind of PLAN_2_8_KINDS) {
      expect(TOOL_KIND_LABELS[kind]).toBeTruthy();
    }
  });

  it("matches the injection's short names verbatim", () => {
    expect(TOOL_KIND_LABELS).toEqual({
      create: "创建",
      write: "写入",
      delete: "删除",
      move: "移动",
      install: "安装",
      build: "构建",
      git: "git",
      download: "下载",
      view: "看图",
      shot: "截图",
      dispatch: "派发",
      wait: "等子会话",
      review: "验收",
      manage: "整理会话",
      models: "看模型",
      memory: "项目记忆",
    });
  });
});

describe("TOOL_KIND_RULES", () => {
  it("keeps the 13 ordered rules from the injection", () => {
    expect(TOOL_KIND_RULES).toHaveLength(13);
    expect(TOOL_KIND_RULES.map((rule) => rule.kind)).toEqual([
      "search",
      "fetch",
      "browser",
      "quiz",
      "session",
      "read",
      "write",
      "edit",
      "exec",
      "process",
      "cron",
      "image",
      "memory",
    ]);
  });
});

describe("classifyToolLabel", () => {
  it("classifies search and web-fetch rows", () => {
    expect(classifyToolLabel("搜索网页：天气")).toEqual({ kind: "search", label: "搜索" });
    expect(classifyToolLabel("web_search")).toEqual({ kind: "search", label: "搜索" });
    expect(classifyToolLabel("pinkie_search")).toEqual({ kind: "search", label: "搜索" });
    expect(classifyToolLabel("看网页")).toEqual({ kind: "fetch", label: "网页" });
    expect(classifyToolLabel("web_fetch")).toEqual({ kind: "fetch", label: "网页" });
  });

  it("puts search / fetch ahead of a plain read label", () => {
    // A label that could read as a file read but mentions web search stays search.
    expect(classifyToolLabel("读取网页搜索结果").kind).toBe("fetch");
    expect(classifyToolLabel("读取文件").kind).toBe("read");
  });

  it("classifies the remaining rule kinds", () => {
    expect(classifyToolLabel("浏览器打开页面")).toEqual({ kind: "browser", label: "浏览器" });
    expect(classifyToolLabel("学习小练习")).toEqual({ kind: "quiz", label: "练习" });
    expect(classifyToolLabel("子会话：项目")).toEqual({ kind: "session", label: "子会话" });
    expect(classifyToolLabel("读取项目资料")).toEqual({ kind: "read", label: "读取" });
    expect(classifyToolLabel("写入文件 a.txt")).toEqual({ kind: "write", label: "写入" });
    expect(classifyToolLabel("应用补丁")).toEqual({ kind: "edit", label: "编辑" });
    expect(classifyToolLabel("执行命令")).toEqual({ kind: "exec", label: "命令" });
    expect(classifyToolLabel("查看进程")).toEqual({ kind: "process", label: "进程" });
    expect(classifyToolLabel("cron 定时任务")).toEqual({ kind: "cron", label: "定时" });
    expect(classifyToolLabel("图片")).toEqual({ kind: "image", label: "图片" });
    expect(classifyToolLabel("项目记忆")).toEqual({ kind: "memory", label: "记忆" });
  });

  it("matches case-insensitively for ascii keywords", () => {
    expect(classifyToolLabel("BROWSER")).toEqual({ kind: "browser", label: "浏览器" });
    expect(classifyToolLabel("Exec")).toEqual({ kind: "exec", label: "命令" });
    expect(classifyToolLabel("MEMORY")).toEqual({ kind: "memory", label: "记忆" });
  });

  it("falls back to the generic 工具 label when nothing matches", () => {
    expect(classifyToolLabel("未知工具")).toEqual({ kind: "other", label: "工具" });
    expect(classifyToolLabel("")).toEqual({ kind: "other", label: "工具" });
  });

  it("tolerates non-string input without throwing", () => {
    expect(classifyToolLabel(undefined as unknown as string)).toEqual({
      kind: "other",
      label: "工具",
    });
    expect(classifyToolLabel(null as unknown as string)).toEqual({ kind: "other", label: "工具" });
  });
});

describe("resolveToolRowKind", () => {
  it("prefers a known explicit data-tool-kind over text regexes", () => {
    // Label text alone would classify as a read, but the explicit kind wins.
    expect(resolveToolRowKind("create", "读取文件")).toEqual({ kind: "create", label: "创建" });
    expect(resolveToolRowKind("delete", "执行命令")).toEqual({ kind: "delete", label: "删除" });
    expect(resolveToolRowKind("memory", "无关文本")).toEqual({ kind: "memory", label: "项目记忆" });
  });

  it("covers every PLAN 2.8 sub-kind as an explicit kind", () => {
    for (const kind of PLAN_2_8_KINDS) {
      expect(resolveToolRowKind(kind, "")).toEqual({ kind, label: TOOL_KIND_LABELS[kind] });
    }
  });

  it("refines build only from structured execution arguments and preserves explicit kinds", () => {
    expect(
      resolveToolRowKind(null, "exec run", { name: "exec", args: { command: "npm run build" } }),
    ).toEqual({ kind: "build", label: "构建" });
    expect(
      resolveToolRowKind(null, "run_command", { name: "run_command", args: { cmd: "pnpm build" } }),
    ).toEqual({ kind: "build", label: "构建" });
    expect(
      resolveToolRowKind("git", "exec", { name: "exec", args: { command: "npm run build" } }),
    ).toEqual({ kind: "git", label: "git" });
    expect(resolveToolRowKind(null, "exec npm run build")).toEqual({ kind: "exec", label: "命令" });
    expect(resolveToolRowKind(null, "exec", { name: "exec", args: "npm run build" })).toEqual({
      kind: "exec",
      label: "命令",
    });
    expect(
      resolveToolRowKind(null, "exec", {
        name: "unknown_tool",
        args: { command: "npm run build" },
      }),
    ).toEqual({ kind: "exec", label: "命令" });
    expect(
      resolveToolRowKind(null, "exec", { name: "exec", args: { command: "npm test" } }),
    ).toEqual({ kind: "exec", label: "命令" });
  });

  it("falls back to label classification for unknown or missing explicit kinds", () => {
    expect(resolveToolRowKind("unknown-kind", "看网页")).toEqual({ kind: "fetch", label: "网页" });
    expect(resolveToolRowKind("", "读取文件")).toEqual({ kind: "read", label: "读取" });
    expect(resolveToolRowKind(null, "浏览器")).toEqual({ kind: "browser", label: "浏览器" });
    expect(resolveToolRowKind(undefined, "搜索网页")).toEqual({ kind: "search", label: "搜索" });
  });
});

describe("summarizeToolKinds", () => {
  it("returns count, parts and a finished-run sentence", () => {
    const summary = summarizeToolKinds(kinds(["读取文件", "读取文件", "执行命令"]));
    expect(summary.count).toBe(3);
    expect(summary.parts).toEqual(["读取 2", "命令 1"]);
    expect(summary.text).toBe("共 3 项工具调用 · 读取 2 · 命令 1");
  });

  it("uses the running-group wording when active", () => {
    const summary = summarizeToolKinds(kinds(["读取文件", "执行命令"]), { active: true });
    expect(summary.text).toBe("工具实时输出 · 已完成 2 项 · 读取 1 · 命令 1");
  });

  it("orders kinds by frequency, highest first", () => {
    const summary = summarizeToolKinds(
      kinds(["执行命令", "读取文件", "读取文件", "读取文件", "看网页", "看网页"]),
    );
    expect(summary.parts).toEqual(["读取 3", "网页 2", "命令 1"]);
  });

  it("keeps only the top 4 kinds by default", () => {
    const summary = summarizeToolKinds(
      kinds(["读取文件", "执行命令", "看网页", "浏览器", "图片", "写入文件"]),
    );
    expect(summary.parts).toHaveLength(4);
    expect(summary.count).toBe(6);
  });

  it("honours a custom maxParts and clamps it", () => {
    const items = kinds(["读取文件", "执行命令", "看网页", "浏览器", "图片"]);
    expect(summarizeToolKinds(items, { maxParts: 2 }).parts).toEqual(["读取 1", "命令 1"]);
    expect(summarizeToolKinds(items, { maxParts: 0 }).parts).toEqual([]);
    expect(summarizeToolKinds(items, { maxParts: -3 }).parts).toEqual([]);
    expect(summarizeToolKinds(items, { maxParts: 2.9 }).parts).toHaveLength(2);
    expect(summarizeToolKinds(items, { maxParts: Number.NaN }).parts).toHaveLength(4);
  });

  it("keeps first-seen order for equal-frequency kinds", () => {
    const summary = summarizeToolKinds(kinds(["执行命令", "读取文件", "看网页"]));
    expect(summary.parts).toEqual(["命令 1", "读取 1", "网页 1"]);
  });

  it("separates different kinds that share a label (no key collision)", () => {
    // The injection keys the tally on `label|kind`, so a label reuse across two
    // kinds still counts separately instead of merging.
    const items: ToolKindInfo[] = [
      { kind: "read", label: "读取" },
      { kind: "custom-read", label: "读取" },
    ];
    const summary = summarizeToolKinds(items);
    expect(summary.count).toBe(2);
    expect(summary.parts).toEqual(["读取 1", "读取 1"]);
  });

  it("handles an empty item list", () => {
    const summary = summarizeToolKinds([]);
    expect(summary).toEqual({ count: 0, parts: [], text: "共 0 项工具调用" });
    expect(summarizeToolKinds([], { active: true }).text).toBe("工具实时输出 · 已完成 0 项");
  });

  it("does not mutate the input items", () => {
    const items = kinds(["读取文件", "执行命令"]);
    const snapshot = items.map((item) => ({ ...item }));
    summarizeToolKinds(items, { maxParts: 1 });
    expect(items).toEqual(snapshot);
  });
});

describe("shouldShowToolLiveBadge", () => {
  it("shows the badge only on the last row of the live group while active", () => {
    expect(shouldShowToolLiveBadge(2, 3, true, true)).toBe(true);
    expect(shouldShowToolLiveBadge(0, 3, true, true)).toBe(false);
    expect(shouldShowToolLiveBadge(1, 3, true, true)).toBe(false);
  });

  it("never shows it for historical groups", () => {
    expect(shouldShowToolLiveBadge(2, 3, false, true)).toBe(false);
  });

  it("never shows it when the run is not active", () => {
    expect(shouldShowToolLiveBadge(2, 3, true, false)).toBe(false);
  });

  it("handles empty groups", () => {
    expect(shouldShowToolLiveBadge(0, 0, true, true)).toBe(false);
    expect(shouldShowToolLiveBadge(-1, 0, true, true)).toBe(false);
  });
});

describe("K6-4c: cle-core tool identifiers classify without a Chinese label", () => {
  // The Control UI renders `toolResult` rows from the raw tool name; the
  // injected module only ever saw Pinkie's localized labels.
  it("maps the read_file / run_command identifiers the chat carries", () => {
    expect(classifyToolLabel("read_file").kind).toBe("read");
    expect(classifyToolLabel("run_command").kind).toBe("exec");
  });

  it("keeps the ordered rules intact for existing labels", () => {
    expect(classifyToolLabel("搜索网页").kind).toBe("search");
    expect(classifyToolLabel("读取文件").kind).toBe("read");
    expect(classifyToolLabel("执行命令").kind).toBe("exec");
  });

  it("prefers a known explicit kind over the extended regexes", () => {
    expect(resolveToolRowKind("custom-kind", "read_file")).toEqual({
      kind: "read",
      label: "读取",
    });
    expect(resolveToolRowKind("memory", "run_command")).toEqual({
      kind: "memory",
      label: "项目记忆",
    });
  });
});
