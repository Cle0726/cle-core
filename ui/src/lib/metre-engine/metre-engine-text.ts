/**
 * K6 metre-engine (2/3: engine stage) — the pure text helpers of super-pinkie
 * `ui/injections/laolao-metre-engine.js`: the small markdown (escape first,
 * then a few common forms; no HTML ever passes through), the diff lines, the
 * 9×9 pixel marks, and the C.le. step for the stage's last line. Texts and
 * rules are the injection's, unchanged.
 */

import { toolPurpose } from "../cle-signature/tool-intent.ts";
import { esc } from "./metre-engine-store.ts";

export type StageItemAttachment = {
  id?: string;
  type?: string;
  name: string;
  mimeType?: string;
  sizeBytes?: number;
};

/** One timeline item of `pinkie.engines.session`'s summary. */
export type StageItem = {
  id: string;
  kind: string;
  status?: string;
  failed?: boolean;
  text?: string;
  attachments?: StageItemAttachment[];
  streaming?: boolean;
  startedAt?: string;
  completedAt?: string;
  command?: string;
  pinkieStatus?: string;
  output?: string;
  exitCode?: number | null;
  file?: string;
  additions?: number | null;
  deletions?: number | null;
  diff?: string;
  count?: number;
  name?: string;
  explanation?: string;
  steps?: Array<{ text: string; status: string }>;
  open?: boolean;
  requestId?: string;
  requestKind?: string;
  app?: string;
  prompt?: string;
  reason?: string;
  options?: Array<{ decision: string; label?: string; warning?: string }>;
  questions?: Array<{
    id: string;
    header?: string;
    question?: string;
    multiSelect?: boolean;
    allowCustom?: boolean;
    options: Array<{ label: string; value: string; description?: string }>;
  }>;
  failureClass?: string;
  resetAt?: string | number;
  detail?: string;
};

export type StageChange = {
  file: string;
  additions: number;
  deletions: number;
  counted?: boolean;
};

export type StageContext = {
  usedTokens: number;
  maxTokens?: number | null;
  percent?: number | null;
  autoCompactThreshold?: number | null;
  inputTokens?: number;
  outputTokens?: number;
  reasoningTokens?: number;
  cachedInputTokens?: number;
};

export type StageSummary = {
  status?: string;
  items: StageItem[];
  changes: StageChange[];
  pending?: unknown[];
  runStartedAt?: string;
  runCompletedAt?: string;
  context?: StageContext | null;
  thread?: {
    title?: string;
    engine?: string;
    engineName?: string;
    plan?: boolean;
    modelOptions?: Record<string, string | boolean>;
  };
};

export function formatTokens(n: number): string {
  if (!Number.isFinite(n) || n < 0) {
    return "0";
  }
  if (n >= 1_000_000) {
    return `${(n / 1_000_000).toFixed(2).replace(/\.?0+$/, "")}M`;
  }
  if (n >= 1000) {
    return `${(n / 1000).toFixed(1).replace(/\.0$/, "")}k`;
  }
  return String(Math.round(n));
}

export function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) {
    return "0 B";
  }
  if (bytes >= 1024 * 1024) {
    return `${(bytes / (1024 * 1024)).toFixed(1).replace(/\.0$/, "")} MB`;
  }
  if (bytes >= 1024) {
    return `${(bytes / 1024).toFixed(1).replace(/\.0$/, "")} KB`;
  }
  return `${Math.round(bytes)} B`;
}

export const STATUS_WORD: Record<string, string> = {
  idle: "",
  running: "在奏",
  waiting: "等你",
  done: "奏完",
  failed: "没奏成",
  stopped: "收住了",
};

export const CLE_VERB: Record<string, string> = {
  think: "思考中",
  read: "正在读取",
  write: "正在写入",
  edit: "正在修改",
  exec: "正在执行",
  ask: "等你确认",
  plan: "正在更新计划",
  reply: "正在回复",
  search: "正在搜索",
  find: "正在查代码",
  test: "正在跑测试",
  tool: "正在用工具",
  done: "完成",
  stopped: "已中断",
  fail: "没奏成",
};

/** A rest sign (9×9, the same drawing as Metre's pixel M): the stage before anything started. */
export const REST = [
  "..##.....",
  "...##....",
  "....##...",
  "...##....",
  "..##.....",
  "...##....",
  "....###..",
  ".....##..",
  "....#....",
];
export const STOP_MARK = [
  "#######",
  "#######",
  "#######",
  "#######",
  "#######",
  "#######",
  "#######",
];

export function pixel(rows: string[], cls: string): string {
  let dots = "";
  rows.forEach((row, y) =>
    [...row].forEach((c, x) => {
      if (c === "#") {
        dots += `<rect x="${x}" y="${y}" width="1" height="1"/>`;
      }
    }),
  );
  return `<svg class="${cls}" viewBox="0 0 ${rows[0].length} ${rows.length}" shape-rendering="crispEdges" aria-hidden="true">${dots}</svg>`;
}

export function inline(text: unknown): string {
  return (
    esc(text)
      .replace(/`([^`\n]+)`/g, "<code>$1</code>")
      .replace(/\*\*([^*\n]+)\*\*/g, "<strong>$1</strong>")
      .replace(/(^|[^*])\*([^*\n]+)\*(?!\*)/g, "$1<em>$2</em>")
      .replace(
        /\[([^\]\n]+)\]\((https?:\/\/[^)\s]+)\)/g,
        '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>',
      )
      // Links to local files in an engine's reply (e.g. [hello.md](file:///Volumes/...)):
      // turn into clickable file buttons carrying the decoded local path (no raw file:// URL).
      .replace(/\[([^\]\n]+)\]\(((?:file:\/\/\/?|\/)[^)\s]*)\)/g, (_all, label, rawHref) => {
        let localPath = String(rawHref).replace(/#.*$/, "");
        if (/^file:/i.test(localPath)) {
          localPath = localPath.replace(/^file:\/\//i, "");
        }
        try {
          localPath = decodeURIComponent(localPath);
        } catch {
          // Keep original when malformed percent-encoding appears.
        }
        localPath = localPath.replace(/^\/([A-Za-z]:[\\/])/, "$1");
        if (!localPath) {
          return `<code>${label}</code>`;
        }
        return `<button type="button" class="markdown-file-link" data-file-path="${esc(localPath)}"><code>${label}</code></button>`;
      })
  );
}

export function md(text: unknown): string {
  const out: string[] = [];
  const lines = String(text || "")
    .replace(/\r\n?/g, "\n")
    .split("\n");
  // Held in an object: the flushers reset it, which plain `let` narrowing cannot see.
  const open: {
    list: { tag: "ul" | "ol"; start: number; items: string[] } | null;
    para: string[];
  } = {
    list: null,
    para: [],
  };
  const flushPara = () => {
    if (open.para.length) {
      out.push(`<p>${open.para.map(inline).join("<br>")}</p>`);
    }
    open.para = [];
  };
  const flushList = () => {
    const list = open.list;
    if (list) {
      let attrs = "";
      if (list.tag === "ol" && list.start !== 1) {
        attrs = ` start="${list.start}"`;
        // The default gutter fits four digits. Reserve space for the widest native marker.
        const digits = String(list.start + list.items.length - 1).length;
        if (digits > 4) {
          attrs += ` style="padding-inline-start: ${digits + 1}ch"`;
        }
      }
      out.push(
        `<${list.tag}${attrs}>${list.items.map((item) => `<li>${inline(item)}</li>`).join("")}</${list.tag}>`,
      );
    }
    open.list = null;
  };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (/^\s*```(\S*)/.test(line)) {
      flushPara();
      flushList();
      const code: string[] = [];
      for (i++; i < lines.length && !/^\s*```/.test(lines[i]); i++) {
        code.push(lines[i]);
      }
      out.push(`<pre class="pk-eng-code"><code>${esc(code.join("\n"))}</code></pre>`);
      continue;
    }
    const heading = /^(#{1,4})\s+(.*)$/.exec(line);
    const bullet = /^\s*[-*+]\s+(.*)$/.exec(line);
    const number = /^\s*(\d+)[.)]\s+(.*)$/.exec(line);
    if (heading) {
      flushPara();
      flushList();
      const level = Math.min(6, heading[1].length + 2);
      out.push(`<h${level}>${inline(heading[2])}</h${level}>`);
    } else if (bullet || number) {
      flushPara();
      const tag = bullet ? "ul" : "ol";
      if (open.list?.tag !== tag) {
        flushList();
      }
      // Only the first marker sets the start. Keep the old fallback beyond nine digits.
      open.list ??= {
        tag,
        start: number && number[1].length <= 9 ? Number(number[1]) : 1,
        items: [],
      };
      open.list.items.push(bullet?.[1] ?? number?.[2] ?? "");
    } else if (!line.trim()) {
      flushPara();
      flushList();
    } else {
      flushList();
      open.para.push(line);
    }
  }
  flushPara();
  flushList();
  return out.join("");
}

export function diffHtml(text: unknown): string {
  return String(text || "")
    .split("\n")
    .slice(0, 4000)
    .map((line) => {
      const cls = /^(diff --git|index |---|\+\+\+)/.test(line)
        ? "meta"
        : line.startsWith("@@")
          ? "hunk"
          : line.startsWith("+")
            ? "add"
            : line.startsWith("-")
              ? "del"
              : "";
      return `<span class="pk-eng-diff__l${cls ? " pk-eng-diff__l--" + cls : ""}">${esc(line) || " "}</span>`;
    })
    .join("");
}

export function secondsBetween(from?: string, to?: string | null, now = Date.now()): number {
  const a = Date.parse(String(from ?? ""));
  const b = to ? Date.parse(to) : now;
  return a && b >= a ? Math.round((b - a) / 1000) : 0;
}

export const spanText = (s: number): string =>
  !(s > 0) ? "" : s < 60 ? `${s} 秒` : `${Math.floor(s / 60)} 分 ${s % 60} 秒`;

/** The step being worked on now → the C.le. step kind and the status-line text. */
export function stepOf(summary: StageSummary | null | undefined): {
  kind: string;
  text: string;
  mono?: boolean;
  purpose?: string;
} {
  if (summary?.pending?.length) {
    return { kind: "ask", text: "" };
  }
  const item = (summary?.items || []).toReversed().find((row) => row.kind !== "note") || null;
  switch (item?.kind) {
    case "thinking":
      return { kind: "think", text: "" };
    case "command": {
      const command = String(item.command || "");
      const kind = /\b(?:test|jest|vitest|pytest|cargo test|go test)\b/.test(command)
        ? "test"
        : "exec";
      return {
        kind,
        purpose: toolPurpose("exec", { command, pinkieStatus: item.pinkieStatus }, kind),
        text: command.split("\n")[0].slice(0, 80),
        mono: true,
      };
    }
    case "edit":
      return {
        kind: "edit",
        text:
          String(item.file || "")
            .split(/[\\/]/)
            .pop() || "",
        mono: true,
      };
    case "search":
      return { kind: "find", text: String(item.text || "") };
    case "web":
      return { kind: "search", text: String(item.text || "") };
    case "tool":
      return {
        kind: "tool",
        text: String(item.name || ""),
        purpose: toolPurpose(item.name || "", { pinkieStatus: item.pinkieStatus }, "tool"),
      };
    case "todo":
    case "plan":
      return { kind: "plan", text: "" };
    case "reply":
      return { kind: item.streaming ? "reply" : "think", text: "" };
    default:
      return { kind: "think", text: "" };
  }
}
