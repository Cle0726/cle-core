// Control UI module implements tool stream display classification and summary.
//
// Migrated from the Pinkie `laolao-tool-stream.js` injection (K6-4). This is a
// pure, browser-safe data module: it never touches the DOM, never schedules a
// MutationObserver or polling timer, never simulates a click and never installs
// a `window.__*` global. Callers feed it tool labels / known kinds and render
// the result themselves.
//
// v2 safety constraints carried over from the injection:
//   1. Never auto-simulate a click on a tool summary. Re-mounting a collapsed
//      tool group pulls large tool bodies back into the DOM, which is the
//      direct cause of chat jump and memory blow-up.
//   2. Keep the native collapsed summary for the current tool group; history
//      tool groups stay mounted on demand only — users expand them manually.
//   3. No scanning of historical tool groups and no global DOM observers here.
//
// Priority rules preserved from the injection:
//   - Search / web-fetch rows sort before plain file reads.
//   - A known `data-tool-kind` hit in TOOL_KIND_LABELS wins over text regexes.
//   - Summaries take the top 4 kinds by frequency, with separate wording for a
//     running group versus a finished one.

import { refine } from "./tool-kind.ts";

export type ToolKindInfo = {
  readonly kind: string;
  readonly label: string;
};

export type ToolKindRule = {
  readonly pattern: RegExp;
  readonly kind: string;
  readonly label: string;
};

/**
 * Ordered label → kind rules, 1:1 with the injection's `KIND_RULES`.
 * Order matters: search and web-fetch must be tested before plain reads.
 */
export const TOOL_KIND_RULES: readonly ToolKindRule[] = [
  { pattern: /搜索网页|搜索资料|web_search|pinkie_search/i, kind: "search", label: "搜索" },
  { pattern: /看网页|读取网页|web_fetch/i, kind: "fetch", label: "网页" },
  { pattern: /浏览器|browser/i, kind: "browser", label: "浏览器" },
  { pattern: /学习小练习|learning_activity/i, kind: "quiz", label: "练习" },
  { pattern: /子会话|pinkie_session/i, kind: "session", label: "子会话" },
  { pattern: /读取文件|读取项目资料|\bread\b|\bread_file\b/i, kind: "read", label: "读取" },
  { pattern: /写入文件|write/i, kind: "write", label: "写入" },
  { pattern: /编辑文件|应用补丁|修改代码|edit|apply_patch/i, kind: "edit", label: "编辑" },
  { pattern: /执行命令|exec|\brun_command\b/i, kind: "exec", label: "命令" },
  { pattern: /查看进程|process/i, kind: "process", label: "进程" },
  { pattern: /cron/i, kind: "cron", label: "定时" },
  { pattern: /image|图片/i, kind: "image", label: "图片" },
  { pattern: /记忆|memory/i, kind: "memory", label: "记忆" },
];

/**
 * PLAN 2.8 sub-kind short names, 1:1 with the injection's `KIND_CN`.
 * `laolao-cle-stage` already resolves these kinds from tool name, arguments and
 * backend records and writes them onto the row as `data-tool-kind`; here they
 * only need a short display label.
 */
export const TOOL_KIND_LABELS: Readonly<Record<string, string>> = {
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
};

const FALLBACK_KIND: ToolKindInfo = { kind: "other", label: "工具" };
const DEFAULT_MAX_PARTS = 4;

/** Classify a human-readable tool label by the first matching ordered rule. */
export function classifyToolLabel(labelText: string): ToolKindInfo {
  const text = typeof labelText === "string" ? labelText : String(labelText ?? "");
  for (const rule of TOOL_KIND_RULES) {
    if (rule.pattern.test(text)) {
      return { kind: rule.kind, label: rule.label };
    }
  }
  return FALLBACK_KIND;
}

/**
 * Resolve a tool row's kind. A known explicit kind (`data-tool-kind` written by
 * the stage) wins over text regexes; otherwise fall back to label matching.
 */
export function resolveToolRowKind(
  explicitKind: string | null | undefined,
  labelText: string,
  call?: { name: string; args?: unknown },
): ToolKindInfo {
  if (typeof explicitKind === "string" && explicitKind) {
    const label = TOOL_KIND_LABELS[explicitKind];
    if (label) {
      return { kind: explicitKind, label };
    }
  }
  const base = classifyToolLabel(labelText);
  // Only the actual structured arguments of a recognized execution tool can
  // refine a command. Result text and display labels are not commands to infer
  // from, and a later Stage-provided explicit kind still takes precedence.
  if (
    base.kind === "exec" &&
    call &&
    /^(?:exec|run[_-]command)$/i.test(call.name) &&
    call.args !== null &&
    typeof call.args === "object" &&
    !Array.isArray(call.args)
  ) {
    const kind = refine(base.kind, call.name, call.args);
    const label = TOOL_KIND_LABELS[kind];
    if (label) {
      return { kind, label };
    }
  }
  return base;
}

export type ToolKindSummaryOptions = {
  readonly active?: boolean;
  readonly maxParts?: number;
};

export type ToolKindSummary = {
  readonly count: number;
  readonly parts: readonly string[];
  readonly text: string;
};

/**
 * Build the group summary: count all items, keep the most frequent kinds (top
 * `maxParts`, default 4, ties in first-seen order) and word it for either a
 * running group or a finished one.
 */
export function summarizeToolKinds(
  items: readonly ToolKindInfo[],
  options: ToolKindSummaryOptions = {},
): ToolKindSummary {
  const counts = new Map<string, { kind: string; label: string; count: number }>();
  for (const item of items) {
    const key = `${item.label}|${item.kind}`;
    const bucket = counts.get(key);
    if (bucket) {
      bucket.count += 1;
    } else {
      counts.set(key, { kind: item.kind, label: item.label, count: 1 });
    }
  }

  const requested = options.maxParts;
  const maxParts =
    typeof requested === "number" && Number.isFinite(requested)
      ? Math.max(0, Math.floor(requested))
      : DEFAULT_MAX_PARTS;

  const parts = Array.from(counts.values())
    .toSorted((a, b) => b.count - a.count)
    .slice(0, maxParts)
    .map((bucket) => `${bucket.label} ${bucket.count}`);

  const count = items.length;
  const detail = parts.length ? ` · ${parts.join(" · ")}` : "";
  const text = options.active
    ? `工具实时输出 · 已完成 ${count} 项${detail}`
    : `共 ${count} 项工具调用${detail}`;

  return { count, parts, text };
}

/**
 * The "进行中" badge belongs only to the last row of the live group while a run
 * is active. Historical groups never get one.
 */
export function shouldShowToolLiveBadge(
  index: number,
  total: number,
  isLiveGroup: boolean,
  active: boolean,
): boolean {
  if (!active || !isLiveGroup || total <= 0) {
    return false;
  }
  return index === total - 1;
}

/** Only an expanded group with tool rows may show the native footer.
 * Legacy owns the measured footer until its script is retired; a closed
 * disclosure never mounts tool bodies merely to display their count.
 */
export function shouldRenderToolStreamFooter(
  expanded: boolean,
  count: number,
  legacyOwner: boolean,
): boolean {
  return expanded && count > 0 && !legacyOwner;
}
