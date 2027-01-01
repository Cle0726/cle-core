/* laolao-cle-stage:v3 —— C.le. 动画放进工作过程的标题行（像 Claude Code 的状态行）
 *
 *   [C.le. 动画]  正在执行 `ls ~/.openclaw/workspace`  12 秒   ›
 *
 * 原生 cle-core 控制器迁移版：
 * - 显式工厂 `createCleStageController(options)`，模块导入零副作用、零全局变量；
 * - 依赖注入 toolKindRefine / toolLabels / pixelRatio / reducedMotion / quietController / spaceLoader；
 * - 显式生命周期 start() / scan() / schedule() / suspend() / resume() / dispose()，不依赖 DOM 观察器。
 */

import {
  pinkieResetOpenToolRuns,
  pinkieSetToolRunOpen,
  pinkieToolRunIsOpen,
  type VirtualToolRunMeta,
} from "../../pages/chat/chat-timeline-view.ts";
import { CLE_SIGNATURE, type CleSignatureGeometry } from "./signature-geometry.ts";
import type { CleSpaceFactoryOptions, CleSpaceInstance } from "./space.ts";
import { createSteps, liveKind, type StepsQueue } from "./steps.ts";
import { localizeToolDetailZh } from "./tool-detail-zh.ts";
import { cleanPurpose, compactTime, toolPurpose } from "./tool-intent.ts";

export const CLE_STAGE_DONE_HOLD = 6900; // 落款全长（含回到签名）
export const CLE_STAGE_ARGS_KEY = "laolao:cle-tool-args:v1";
export const CLE_STAGE_ARGS_MAX = 600;

const SVG_NS = "http://www.w3.org/2000/svg";
const QUIZ_KINDS = /^(?:single_choice|multiple_choice|fill_blank|short_answer|batch)$/;
const STOPPED_RE = /中断|失败|出错|错误|取消|interrupt|abort|fail|error|cancel/i;
const BG_IMAGE_STARTED_RE = /Background task started for \w+ generation\b/;
const INTERNAL_USER_RE =
  /^(?:A background task completed|<<<BEGIN_OPENCLAW_INTERNAL|\[pinkie-|\u2063|\[chat\.history omitted|\[System\])/;
const BG_HINT_MAX_MS = 10 * 60 * 1000;

export const CLE_STAGE_VERB: Readonly<Record<string, string>> = Object.freeze({
  think: "思考中",
  read: "正在读取",
  write: "正在写入",
  edit: "正在修改",
  exec: "正在执行",
  ask: "等你确认",
  plan: "正在更新计划",
  reply: "正在回复",
  image: "图片生成中",
  done: "完成",
  stopped: "已中断",
  ok: "这一步完成",
  fail: "这一步没成功",
  search: "正在搜索",
  fetch: "正在看网页",
  browse: "正在用浏览器",
  find: "正在查代码",
  test: "正在跑测试",
  quiz: "正在出题",
  lab: "正在搭小互动",
  grade: "正在批改",
  note: "正在记进手账",
  session: "正在安排子会话",
  show: "正在打开工作台",
  computer: "正在操作电脑",
  webgpt: "正在和网页 GPT 协作",
  cron: "正在设定时",
  tool: "正在用工具",
  // PLAN 2.8 补全（和 tool-kind 的 ING 一致）
  create: "正在创建",
  delete: "正在删除",
  move: "正在移动",
  install: "正在安装",
  build: "正在构建",
  git: "正在提交",
  download: "正在下载",
  view: "正在看图片",
  shot: "正在截图",
  dispatch: "正在派发",
  wait: "在等子会话",
  review: "正在验收",
  manage: "正在整理会话",
  models: "正在看可用模型",
  memory: "正在翻项目记忆",
});

// 工具名 → 类别。类别决定标题行的动作词、展开后那一行的说法和色点。
export const CLE_STAGE_TOOL_KIND: Readonly<Record<string, string>> = Object.freeze({
  read: "read",
  workbench_read: "read",
  learning_library: "read",
  learning_material: "read",
  memory_get: "memory",
  write: "write",
  edit: "edit",
  apply_patch: "edit",
  code_edit: "edit",
  multiedit: "edit",
  exec: "exec",
  bash: "exec",
  process: "exec",
  code_check: "exec",
  run_tests: "test",
  code_search: "find",
  code_refs: "find",
  grep: "find",
  glob: "find",
  web_search: "search",
  pinkie_search: "search",
  web_fetch: "fetch",
  browser: "browse",
  app_browser: "browse",
  image: "image",
  image_generate: "image",
  imagegen: "image",
  plan_update: "plan",
  update_plan: "plan",
  ask_user: "ask",
  pinkie_mode_ask: "ask",
  learning_activity: "quiz",
  learning_desk: "note",
  clekk_memory: "memory",
  memory_search: "memory",
  pinkie_session_start: "session",
  pinkie_sessions: "manage",
  pinkie_models: "models",
  pinkie_model_capability: "models",
  metre_memory: "memory",
  pinkie_session_message: "session",
  pinkie_session_list: "session",
  pinkie_session_title: "session",
  sessions_spawn: "session",
  sessions_send: "session",
  subagents: "session",
  workbench_show: "show",
  computer: "computer",
  computer_flow: "computer",
  web_gpt_activity: "webgpt",
  web_gpt: "webgpt",
  cron: "cron",
});

export const CLE_STAGE_MODE_CN: Readonly<Record<string, string>> = Object.freeze({
  chat: "唠嗑模式",
  ideas: "想法模式",
  project: "项目模式",
  learning: "学习模式",
  unrestricted: "无限制模式",
  metre: "Metre",
});

const SESSIONS_ACTION_CN: Readonly<Record<string, string>> = Object.freeze({
  list: "列会话",
  search: "搜会话",
  read: "读会话记录",
  create: "新建会话",
  restore: "恢复会话",
  stop: "停下会话",
  stop_children: "停下子会话",
  archive: "归档会话",
  unarchive: "取消归档",
  delete: "删除会话",
  rename: "改会话名",
  move: "移动会话",
});

export interface CleToolTrace {
  created?: boolean;
  name?: string;
  command?: string;
  images?: readonly unknown[];
}

export type CleToolKindRefineFn = (
  base: string,
  name: string,
  args?: Record<string, unknown> | null,
  trace?: CleToolTrace | null,
) => string;

export interface CleToolKindRefiner {
  refine?: CleToolKindRefineFn;
  ofCommand?: (cmd: string) => string;
  ing?: (kind: string, argsOrText?: Record<string, unknown> | string | null) => string;
  done?: (kind: string, what?: string) => string;
  rowCallId?: (row: Element) => string;
}

export interface CleQuietRegistration {
  suspend: () => void;
  resume?: () => void;
}

export interface CleQuietController {
  register: (id: string, hooks: CleQuietRegistration) => (() => void) | void;
  unregister?: (id: string) => void;
  loadSignature?: () => Promise<void> | void;
}

export type CleSpaceLoader = (
  host: HTMLElement,
  options: CleSpaceFactoryOptions,
) => Promise<CleSpaceInstance | null> | CleSpaceInstance | null;

export interface CleChatMessagePartLike {
  text?: unknown;
}

export interface CleChatMessageLike {
  role?: string;
  content?: string | readonly CleChatMessagePartLike[];
  timestamp?: number | string;
}

export interface CleStoredToolArgs {
  purpose?: string;
  ended?: number;
  failed?: boolean;
  session?: string;
  k: string;
  t: string;
  m: boolean;
  n?: string;
  at: number;
}

export interface CleStageRunState {
  on: boolean;
  seen: boolean;
  since: number;
  endedAt: number;
  stopped: boolean;
  kind: string;
  text: string;
  mono: boolean;
  quick: boolean;
  quiet: number;
}

export interface CleGatewayEventPayload {
  sessionKey?: string;
  stream?: string;
  state?: string;
  data?: {
    phase?: string;
    aborted?: boolean;
    stopReason?: string;
    toolCallId?: string;
    name?: string;
    args?: Record<string, unknown> | null;
    meta?: string;
    isError?: boolean;
    kind?: string;
  };
}

export interface CleGatewayEventDetail {
  event?: string;
  payload?: CleGatewayEventPayload;
}

export interface CleToolTraceEventDetail {
  callId?: string;
  trace?: CleToolTrace;
}

export interface CleStageControllerOptions {
  doc?: Document;
  win?: Window;
  storage?: Pick<Storage, "getItem" | "setItem"> | null;
  signature?: CleSignatureGeometry;
  toolKindRefine?: CleToolKindRefiner | CleToolKindRefineFn | null;
  toolLabels?: Readonly<Record<string, string>> | null;
  getToolKindRefine?: () => CleToolKindRefiner | CleToolKindRefineFn | null | undefined;
  getToolLabels?: () => Readonly<Record<string, string>> | null | undefined;
  toolImageTraces?:
    | Readonly<Record<string, CleToolTrace>>
    | (() => Readonly<Record<string, CleToolTrace>> | null | undefined)
    | null;
  pixelRatio?: number | ((maxRatio: number) => number);
  reducedMotion?: boolean | (() => boolean);
  webglSupported?: () => boolean;
  quietController?: CleQuietController | null;
  spaceLoader?: CleSpaceLoader | null;
  getSessionKey?: () => string;
  getChatMessages?: () => readonly CleChatMessageLike[] | null | undefined;
  isMetreMode?: () => boolean;
  eagerLoadSpace?: boolean;
  pendingImagePollMs?: number;
  scanDelayMs?: number;
  doneHoldMs?: number;
  now?: () => number;
  setTimeoutFn?: (fn: () => void, ms: number) => ReturnType<typeof setTimeout>;
  clearTimeoutFn?: (id: ReturnType<typeof setTimeout>) => void;
  setIntervalFn?: (fn: () => void, ms: number) => ReturnType<typeof setInterval>;
  clearIntervalFn?: (id: ReturnType<typeof setInterval>) => void;
}

export interface CleStageController {
  start: () => void;
  scan: () => void;
  schedule: () => void;
  handleGatewayEvent: (detail: CleGatewayEventDetail | null | undefined) => void;
  handleToolTrace: (detail: CleToolTraceEventDetail | null | undefined) => void;
  handleSessionSelected: () => void;
  suspend: () => void;
  resume: () => void;
  dispose: () => void;
  canAnimate: () => boolean;
  readonly run: CleStageRunState;
  readonly steps: StepsQueue;
  readonly space: CleSpaceInstance | null;
  readonly args: Record<string, CleStoredToolArgs>;
  readonly started: boolean;
  readonly suspended: boolean;
  readonly disposed: boolean;
}

export function normToolName(s: unknown): string {
  return String(s ?? "")
    .trim()
    .toLowerCase()
    .replace(/[\s.-]+/g, "_");
}

function normalizeRefiner(
  refiner: CleToolKindRefiner | CleToolKindRefineFn | null | undefined,
): CleToolKindRefiner | null {
  if (!refiner) {
    return null;
  }
  if (typeof refiner === "function") {
    return { refine: refiner };
  }
  return refiner;
}

/** 一次工具调用归哪一类：看名字；出题工具再看它这次是出题、批改还是搭互动 */
export function kindOfToolCall(
  name: unknown,
  args?: Record<string, unknown> | null,
  trace?: CleToolTrace | null,
  toolKindRefine?: CleToolKindRefiner | CleToolKindRefineFn | null,
): string {
  const norm = normToolName(name);
  const k = Object.hasOwn(CLE_STAGE_TOOL_KIND, norm) ? CLE_STAGE_TOOL_KIND[norm] : "";
  const refiner = normalizeRefiner(toolKindRefine);
  // 细分（创建 / 删除 / 安装 / 看图片 / 截图 / 派发…）：判定不了就是原来的类别
  if (k && k !== "quiz") {
    return refiner?.refine ? refiner.refine(k, norm, args, trace) : k;
  }
  if (k !== "quiz") {
    return k;
  }
  const a = args && typeof args === "object" ? args : {};
  if (a.action && a.action !== "present") {
    return "grade";
  }
  return !a.kind || QUIZ_KINDS.test(String(a.kind)) ? "quiz" : "lab";
}

export function kindOfLabel(
  text: unknown,
  options: {
    toolLabels?: Readonly<Record<string, string>> | null;
    toolKindRefine?: CleToolKindRefiner | CleToolKindRefineFn | null;
  } = {},
): string {
  const byName = kindOfToolCall(text, null, null, options.toolKindRefine);
  if (byName) {
    return byName;
  }
  // 标签上是中文名：反查工具名
  const labels = options.toolLabels ?? {};
  const label = String(text ?? "").trim();
  for (const name of Object.keys(labels)) {
    if (labels[name] === label && Object.hasOwn(CLE_STAGE_TOOL_KIND, name)) {
      return kindOfToolCall(name, null, null, options.toolKindRefine);
    }
  }
  const s = String(text ?? "").toLowerCase();
  const normalized = normToolName(s);
  // 原生标签里夹着工具名（「网页搜索 · web_search」、「Web Search」）
  for (const name of Object.keys(CLE_STAGE_TOOL_KIND)) {
    if (name.length > 4 && normalized.includes(name)) {
      return CLE_STAGE_TOOL_KIND[name];
    }
  }
  if (/plan_update|更新工作计划/.test(s)) {
    return "plan";
  }
  if (/apply_patch|\bpatch\b|\bedit\b|multiedit|replace|修改|编辑|替换|补丁/.test(s)) {
    return "edit";
  }
  if (/\bwrite\b|\bcreate\b|notebook|写入|新建|创建|保存/.test(s)) {
    return "write";
  }
  if (
    /\bread\b|fetch|search|grep|glob|\blist\b|\bls\b|browse|web|查看|读取|搜索|浏览|查找|检索/.test(
      s,
    )
  ) {
    return "read";
  }
  return "exec";
}

const firstLine = (s: unknown): string =>
  String(s ?? "")
    .split("\n")
    .map((x) => x.trim())
    .find(Boolean) ?? "";

const homeless = (p: unknown): string => String(p).replace(/^\/Users\/[^/]+/, "~");

/** 状态行里要能一眼看出「在跑什么」：命令原文、文件路径、搜索词、网址 */
export function formatToolArgText(
  name: unknown,
  args?: Record<string, unknown> | null,
  meta?: string,
): { text: string; mono: boolean } {
  const a = args && typeof args === "object" ? args : {};
  let t: string;
  let mono = true;
  const path = a.path ?? a.file_path ?? a.filePath ?? a.file;

  // 计划：状态行上显示正在做的那一项
  if (name === "plan_update" && Array.isArray(a.items)) {
    const items = a.items as Array<{ status?: string; text?: unknown } | null>;
    const item =
      items.find((x) => x && x.status === "in_progress") ??
      items.find((x) => x && x.status !== "completed");
    return { text: item ? firstLine(item.text) : "全部完成", mono: false };
  }
  // 派发：状态行说派给了哪个模式
  if (
    name === "pinkie_session_start" &&
    typeof a.mode === "string" &&
    Object.hasOwn(CLE_STAGE_MODE_CN, a.mode)
  ) {
    return { text: CLE_STAGE_MODE_CN[a.mode], mono: false };
  }
  // 网关把名叫 session / key 的字段一律打成 ***（当成密钥了）：管会话时说做了什么，不显示那串星号
  if (name === "pinkie_model_capability" && a.model) {
    const bits: string[] = [];
    if (a.vision === true) {
      bits.push("开启看图");
    } else if (a.vision === false) {
      bits.push("关闭看图");
    }
    if (a.reasoning === true) {
      bits.push("开启思考");
    } else if (a.reasoning === false) {
      bits.push("关闭思考");
    }
    if (a.contextWindow) {
      bits.push(`上下文 ${String(a.contextWindow)}`);
    }
    if (a.maxTokens === 0) {
      bits.push("回复上限恢复默认");
    } else if (a.maxTokens) {
      bits.push(`最大回复 ${String(a.maxTokens)}`);
    }
    return {
      text: bits.length ? `${firstLine(a.model)}（${bits.join("、")}）` : firstLine(a.model),
      mono: false,
    };
  }
  if (name === "pinkie_sessions") {
    const action = typeof a.action === "string" ? a.action : "";
    const what = Object.hasOwn(SESSIONS_ACTION_CN, action) ? SESSIONS_ACTION_CN[action] : "";
    const extra =
      action === "rename" && a.title
        ? `：${firstLine(a.title)}`
        : action === "search" && a.query
          ? `：${firstLine(a.query)}`
          : "";
    if (what) {
      return { text: what + extra, mono: false };
    }
  }
  if (a.command || a.cmd) {
    t = firstLine(a.command || a.cmd);
  } else if (path) {
    t = homeless(path);
    const from = Number(a.offset ?? a.start_line ?? 0);
    const n = Number(a.limit ?? 0);
    if (from || n) {
      t += `:${from || 1}${n ? `–${(from || 1) + n - 1}` : ""}`;
    }
  } else if (a.query || a.q) {
    t = firstLine(a.query ?? a.q);
    mono = false;
  } else if (a.url) {
    t = String(a.url);
  } else if (meta) {
    t = localizeToolDetailZh(firstLine(meta));
    mono = false;
  } else {
    // 先找像标题、题干的字段；action / kind 这类开关值（present、list…）不当说明
    const keys = [
      "title",
      "question",
      "stem",
      "prompt",
      "topic",
      "task",
      "message",
      "text",
      "name",
      "label",
    ];
    const skip =
      /^(?:action|kind|mode|area|type|status|pinkieStatus|format|lesson_phase|activity_id|id)$/;
    const shown = (x: unknown): x is string =>
      typeof x === "string" && x.trim().length > 0 && !/^\*{3,}$/.test(x.trim());
    const v =
      keys.map((k) => a[k]).find(shown) ??
      Object.entries(a)
        .filter(([k]) => !skip.test(k))
        .map(([, x]) => x)
        .find(shown);
    t = firstLine(v);
    mono = false;
  }
  if (!t && meta) {
    t = localizeToolDetailZh(firstLine(meta));
    mono = false;
  }
  return { text: t.length > 160 ? `${t.slice(0, 159)}…` : t, mono };
}

export function formatDurationZh(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000));
  return s < 60 ? `${s} 秒` : `${Math.floor(s / 60)} 分 ${s % 60} 秒`;
}

export function isStoppedText(text: string): boolean {
  return STOPPED_RE.test(text);
}

const cnNum = (n: number): string => (n === 1 ? "一" : n === 2 ? "两" : String(n));

export function formatDoneWord(
  kind: string,
  n: number,
  what = "",
  toolKindRefine?: CleToolKindRefiner | CleToolKindRefineFn | null,
): string {
  const refiner = normalizeRefiner(toolKindRefine);
  switch (kind) {
    case "exec":
      return `运行了 ${n} 个命令`;
    case "read":
      return `读了 ${n} 个文件`;
    case "write":
      return `写了 ${n} 个文件`;
    case "edit":
      return `改了 ${n} 个文件`;
    case "plan":
      return n > 1 ? `更新了 ${n} 次计划` : "更新了计划";
    case "search":
      return `搜了 ${n} 次网页`;
    case "fetch":
      return `看了 ${n} 个网页`;
    case "browse":
      return `用浏览器看了 ${n} 次`;
    case "find":
      return `查了 ${n} 次代码`;
    case "test":
      return `跑了 ${n} 次测试`;
    case "quiz":
      return `出了${cnNum(n)}道练习`;
    case "lab":
      return `做了${cnNum(n)}个小互动`;
    case "grade":
      return `批改了 ${n} 次`;
    case "note":
      return `记了 ${n} 条手账`;
    case "memory":
      return "翻了项目记忆";
    case "session":
      return `安排了 ${n} 次子会话`;
    case "show":
      return `在工作台打开了 ${n} 个文件`;
    case "computer":
      return `操作了 ${n} 次电脑`;
    case "webgpt":
      return `和网页 GPT 协作了 ${n} 次`;
    case "image":
      return `生成了 ${n} 张图`;
    case "ask":
      return `问了你 ${n} 次`;
    case "cron":
      return `设了 ${n} 个定时`;
    case "create":
      return n === 1 && refiner?.done ? refiner.done("create", what) : `创建了 ${n} 个文件`;
    case "delete":
      return n === 1 && refiner?.done ? refiner.done("delete", what) : `删除了 ${n} 次`;
    case "move":
      return n === 1 && refiner?.done ? refiner.done("move", what) : `移动了 ${n} 次`;
    case "install":
      return n === 1 && refiner?.done ? refiner.done("install", what) : `安装了 ${n} 次`;
    case "build":
      return n === 1 ? "构建完成" : `构建了 ${n} 次`;
    case "git":
      return n === 1 && refiner?.done ? refiner.done("git", what) : `git 操作了 ${n} 次`;
    case "download":
      return n === 1 && refiner?.done ? refiner.done("download", what) : `下载了 ${n} 个文件`;
    case "view":
      return n === 1 && refiner?.done ? refiner.done("view", what) : `看了 ${n} 张图片`;
    case "shot":
      return n === 1 ? "截了一张图" : `截了 ${n} 张图`;
    case "dispatch":
      return n === 1 && refiner?.done ? refiner.done("dispatch", what) : `派出了 ${n} 个子会话`;
    case "wait":
      return "等子会话";
    case "review":
      return "验收了";
    case "manage":
      return n === 1 ? "整理了会话" : `整理了 ${n} 次会话`;
    case "models":
      return "看了可用模型";
    default:
      return `用了 ${n} 个工具`;
  }
}

function messageText(m: CleChatMessageLike | null | undefined): string {
  const c = m?.content;
  if (typeof c === "string") {
    return c;
  }
  if (Array.isArray(c)) {
    return c.map((p) => (p && typeof p.text === "string" ? p.text : "")).join("\n");
  }
  return "";
}

/**
 * 计算当前轮次已发起但尚未交付 MEDIA 的后台生图数量（10 分钟后过期）。
 */
export function countPendingBackgroundImages(
  messages: readonly CleChatMessageLike[] | null | undefined,
  now: number = Date.now(),
): number {
  if (!Array.isArray(messages) || !messages.length) {
    return 0;
  }
  let start = 0;
  for (let k = messages.length - 1; k >= 0; k--) {
    const m = messages[k];
    if (m && m.role === "user" && !INTERNAL_USER_RE.test(messageText(m).trim())) {
      start = k + 1;
      break;
    }
  }
  let started = 0;
  let delivered = 0;
  let since = 0;
  for (let k = start; k < messages.length; k++) {
    const m = messages[k];
    const t = messageText(m);
    if (m.role === "toolResult" && BG_IMAGE_STARTED_RE.test(t)) {
      started++;
      if (!since) {
        since = Number(m.timestamp) || now;
      }
    } else if (m.role === "assistant") {
      delivered += (t.match(/^MEDIA:/gm) ?? []).length;
    }
  }
  if (!started || delivered >= started || now - since > BG_HINT_MAX_MS) {
    return 0;
  }
  return started - delivered;
}

function isPromiseLike<T>(value: T | Promise<T>): value is Promise<T> {
  return (
    value !== null &&
    (typeof value === "object" || typeof value === "function") &&
    "then" in value &&
    typeof (value as { then?: unknown }).then === "function"
  );
}

export function createCleStageController(
  options: CleStageControllerOptions = {},
): CleStageController {
  const doc = options.doc ?? document;
  const win = options.win ?? doc.defaultView ?? window;
  const root = doc.documentElement;
  const signature = options.signature ?? CLE_SIGNATURE;
  const currentRefiner = () =>
    normalizeRefiner(options.getToolKindRefine?.() ?? options.toolKindRefine);
  const currentToolLabels = () => options.getToolLabels?.() ?? options.toolLabels ?? {};
  const quietController = options.quietController ?? null;
  const spaceLoader = options.spaceLoader ?? null;
  const now = options.now ?? (() => Date.now());
  const scheduleTimeout =
    options.setTimeoutFn ?? ((fn: () => void, ms: number) => setTimeout(fn, ms));
  const cancelTimeout =
    options.clearTimeoutFn ?? ((id: ReturnType<typeof setTimeout>) => clearTimeout(id));
  const scheduleInterval =
    options.setIntervalFn ?? ((fn: () => void, ms: number) => setInterval(fn, ms));
  const cancelInterval =
    options.clearIntervalFn ?? ((id: ReturnType<typeof setInterval>) => clearInterval(id));

  const doneHoldMs = options.doneHoldMs ?? CLE_STAGE_DONE_HOLD;
  const scanDelayMs = options.scanDelayMs ?? 120;
  const pendingImagePollMs = options.pendingImagePollMs ?? 2000;

  let storage: Pick<Storage, "getItem" | "setItem"> | null = null;
  if (options.storage !== undefined) {
    storage = options.storage;
  } else {
    try {
      storage = win.localStorage ?? null;
    } catch {
      storage = null;
    }
  }

  let storedArgs: Record<string, CleStoredToolArgs> = Object.create(null);
  if (storage) {
    try {
      const raw = storage.getItem(CLE_STAGE_ARGS_KEY);
      const parsed = raw ? (JSON.parse(raw) as unknown) : null;
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        storedArgs = Object.assign(Object.create(null), parsed);
      }
    } catch {
      storedArgs = Object.create(null);
    }
  }

  let argsTimer: ReturnType<typeof setTimeout> | undefined;
  function saveArgs(): void {
    if (!storage) {
      return;
    }
    if (argsTimer !== undefined) {
      cancelTimeout(argsTimer);
    }
    argsTimer = scheduleTimeout(() => {
      argsTimer = undefined;
      const ids = Object.keys(storedArgs);
      if (ids.length > CLE_STAGE_ARGS_MAX) {
        const dropIds = ids
          .toSorted((a, b) => (storedArgs[a]?.at || 0) - (storedArgs[b]?.at || 0))
          .slice(0, ids.length - CLE_STAGE_ARGS_MAX);
        for (const id of dropIds) {
          delete storedArgs[id];
        }
      }
      try {
        storage?.setItem(CLE_STAGE_ARGS_KEY, JSON.stringify(storedArgs));
      } catch {
        // Ignore quota / privacy mode storage errors.
      }
    }, 500);
  }

  function resolveImageTraces(): Readonly<Record<string, CleToolTrace>> {
    if (!options.toolImageTraces) {
      return {};
    }
    if (typeof options.toolImageTraces === "function") {
      return options.toolImageTraces() ?? {};
    }
    return options.toolImageTraces;
  }

  function isMetreNow(): boolean {
    if (options.isMetreMode) {
      return Boolean(options.isMetreMode());
    }
    return root.getAttribute("data-laolao-mode") === "metre";
  }

  // Preserve live text nodes. Replacing children on every timer tick makes
  // WebView2 invalidate ancestor :has() selectors across the entire history.
  function writeLabel(node: Element, value: string): void {
    const text = node.firstChild;
    if (value && text?.nodeType === 3 && !text.nextSibling) {
      text.nodeValue = value;
    } else {
      node.textContent = value;
    }
  }

  function isReducedMotion(): boolean {
    if (typeof options.reducedMotion === "boolean") {
      return options.reducedMotion;
    }
    if (typeof options.reducedMotion === "function") {
      return Boolean(options.reducedMotion());
    }
    return Boolean(win.matchMedia?.("(prefers-reduced-motion: reduce)").matches);
  }

  let webglSupportedCache: boolean | null = null;
  function isWebglOk(): boolean {
    if (options.webglSupported) {
      return Boolean(options.webglSupported());
    }
    if (webglSupportedCache !== null) {
      return webglSupportedCache;
    }
    try {
      const c = doc.createElement("canvas");
      const gl = c.getContext("webgl2") || c.getContext("webgl");
      const ok = Boolean(gl);
      try {
        (gl as WebGLRenderingContext | null)?.getExtension?.("WEBGL_lose_context")?.loseContext?.();
      } catch {
        // Ignore loseContext errors in software/mock WebGL environments.
      }
      webglSupportedCache = ok;
      return ok;
    } catch {
      webglSupportedCache = false;
      return false;
    }
  }

  let started = false;
  let suspended = false;
  let disposed = false;

  let space: CleSpaceInstance | null = null;
  let spaceLoading = false;
  let spaceEpoch = 0;
  let glyph: HTMLSpanElement | null = null;
  let owner: HTMLElement | null = null;
  let live: HTMLElement | null = null;
  let finishing: HTMLElement | null = null;
  let finishInfo: { stopped: boolean; took: string } | null = null;
  let liveSince = 0;
  let tickTimer: ReturnType<typeof setInterval> | undefined;
  let doneTimer: ReturnType<typeof setTimeout> | undefined;
  let scanTimer: ReturnType<typeof setTimeout> | undefined;
  let pollTimer: ReturnType<typeof setInterval> | undefined;
  let quietUnregister: (() => void) | null = null;

  const openRuns = new Set<string>();
  const seenSteps = new WeakSet<Element>();
  let cachedOutlinePaths: string[] | null = null;

  const run: CleStageRunState = {
    on: false,
    seen: false,
    since: 0,
    endedAt: 0,
    stopped: false,
    kind: "think",
    text: "",
    mono: false,
    quick: false,
    quiet: 0,
  };

  // 「减少动效」不停这个思考动画（用户 12-29：没有它整个画面像 PPT），见 spotlight()。
  const canAnimate = (): boolean =>
    !disposed && !suspended && !root.hasAttribute("data-pinkie-lite") && isWebglOk();

  function clearTick(): void {
    if (tickTimer !== undefined) {
      cancelInterval(tickTimer);
      tickTimer = undefined;
    }
  }

  function clearDoneTimer(): void {
    if (doneTimer !== undefined) {
      cancelTimeout(doneTimer);
      doneTimer = undefined;
    }
  }

  function clearScanTimer(): void {
    if (scanTimer !== undefined) {
      cancelTimeout(scanTimer);
      scanTimer = undefined;
    }
  }

  function clearPollTimer(): void {
    if (pollTimer !== undefined) {
      cancelInterval(pollTimer);
      pollTimer = undefined;
    }
  }

  const normalizeSessionKey = (key: string): string => (key === "main" ? "agent:main:main" : key);
  type StagePane = HTMLElement & {
    active?: boolean;
    state?: { sessionKey?: string; chatMessages?: readonly CleChatMessageLike[] };
  };
  // Asked many times in one scan. A live collection walks the page once per DOM
  // change; querySelectorAll walked all of a long chat every single time.
  const paneElements = doc.getElementsByTagName("openclaw-chat-pane");
  function panes(): StagePane[] {
    return Array.from<Element>(paneElements) as StagePane[];
  }
  function uniquePane(candidates: StagePane[]): StagePane | null {
    if (candidates.length === 1) {
      return candidates[0];
    }
    const active = candidates.filter((pane) => pane.active === true);
    return active.length === 1 ? active[0] : null;
  }
  function selectedPane(): StagePane | null {
    const key = getSessionKey();
    return key
      ? uniquePane(
          panes().filter((pane) => normalizeSessionKey(pane.state?.sessionKey ?? "") === key),
        )
      : null;
  }
  function selectedScope(): ParentNode {
    return panes().length ? (selectedPane() ?? doc.createDocumentFragment()) : doc;
  }
  function getSessionKey(): string {
    if (options.getSessionKey) {
      return normalizeSessionKey(options.getSessionKey());
    }
    let url: URL | null = null;
    try {
      url = new URL(win.location.href);
    } catch {
      // Ignore malformed location URLs in test environments.
    }
    const active = doc.querySelector<HTMLElement>(
      ".sidebar-recent-session--active[data-session-key]",
    );
    const candidates = panes();
    const pane = uniquePane(candidates);
    const explicit = url?.searchParams.get("session") || active?.dataset.sessionKey;
    if (explicit) {
      return normalizeSessionKey(explicit);
    }
    if (candidates.length > 1 && !pane) {
      return "";
    }
    const shell = doc.querySelector("openclaw-app-shell") as {
      context?: { gateway?: { snapshot?: { sessionKey?: string } } };
    } | null;
    const raw = pane?.state?.sessionKey || shell?.context?.gateway?.snapshot?.sessionKey || "";
    if (raw) {
      return normalizeSessionKey(raw);
    }
    const mode = root.getAttribute("data-laolao-mode") || "chat";
    return url && /^\/(?:chat(?:\/|$)|$)/.test(url.pathname)
      ? `agent:${/^(?:project|thinking|learning|unrestricted|metre)$/.test(mode) ? mode : "main"}:main`
      : "";
  }

  let lastContextKey: string | null = null;
  function syncSessionContext(): string {
    const key = getSessionKey();
    if (lastContextKey !== null && lastContextKey !== key) {
      handleSessionSelected();
    }
    lastContextKey = key;
    return key;
  }

  function getChatMessages(): readonly CleChatMessageLike[] | null {
    if (options.getChatMessages) {
      return options.getChatMessages() ?? null;
    }
    return selectedPane()?.state?.chatMessages ?? null;
  }

  function callIdOf(row: Element): string {
    const refiner = currentRefiner();
    const host = row.closest<HTMLElement>("[data-message-id]");
    const match = host ? /^tool:[^:]+:([^:]+)/.exec(host.dataset.messageId ?? "") : null;
    if (match) {
      return match[1];
    }
    return refiner?.rowCallId ? refiner.rowCallId(row) : "";
  }

  function sessionRecord(id: string | undefined): CleStoredToolArgs | undefined {
    const record = id ? storedArgs[id] : undefined;
    // Older records predate session tagging.
    return record?.session === undefined || record.session === lastContextKey ? record : undefined;
  }

  function kindOfRow(row: Element): string {
    const refiner = currentRefiner();
    const toolLabels = currentToolLabels();
    const id = callIdOf(row);
    const rec = sessionRecord(id);
    if (rec?.k) {
      return rec.k;
    }
    const label = row.querySelector(".chat-tool-msg-summary__label");
    const labelText = label?.textContent ?? "";
    const byName = label ? kindOfLabel(labelText, { toolLabels, toolKindRefine: refiner }) : "exec";
    const traces = resolveImageTraces();
    const traced = id ? traces[id] : undefined;
    if (byName === "read" && traced?.images && traced.images.length > 0) {
      return "view";
    }
    if (byName === "exec" && label && /exec|执行|命令|bash|shell|terminal/i.test(labelText)) {
      const names = row.querySelector(".chat-tool-msg-summary__names");
      const cmdKind = names && refiner?.ofCommand ? refiner.ofCommand(names.textContent ?? "") : "";
      return cmdKind || byName;
    }
    if (byName !== "exec") {
      return byName;
    }
    return kindOfLabel(row.textContent ?? "", { toolLabels, toolKindRefine: refiner });
  }

  function cards(): NodeListOf<HTMLElement> {
    return selectedScope().querySelectorAll<HTMLElement>(
      ".chat-group--process details.pinkie-process",
    );
  }

  function lastCard(): HTMLElement | null {
    const all = cards();
    return all.length ? all[all.length - 1] : null;
  }

  function busy(): boolean {
    return [...selectedScope().querySelectorAll(".chat-send-btn--stop")].some(
      (b) => !/语音|voice|听写|dictat/i.test(b.getAttribute("aria-label") ?? ""),
    );
  }

  function turnCard(): HTMLElement | null {
    const groups = selectedScope().querySelectorAll(".chat-thread-inner > .chat-group");
    for (let i = groups.length - 1; i >= 0; i--) {
      const g = groups[i];
      if (g.classList.contains("user")) {
        return null;
      }
      if (g.classList.contains("chat-group--process")) {
        const d = g.querySelector<HTMLElement>("details.pinkie-process");
        if (d) {
          return d;
        }
      }
    }
    return null;
  }

  function staticGlyph(): HTMLSpanElement {
    if (!cachedOutlinePaths) {
      const host = doc.createElementNS(SVG_NS, "svg");
      host.style.cssText = "position:absolute;width:0;height:0;visibility:hidden";
      doc.body.append(host);
      cachedOutlinePaths = signature.outline(host);
      host.remove();
    }
    const span = doc.createElement("span");
    span.className = "cle-glyph cle-glyph--static";
    const svg = doc.createElementNS(SVG_NS, "svg");
    svg.setAttribute("viewBox", `0 0 ${signature.view.w} ${signature.view.h}`);
    svg.setAttribute("aria-hidden", "true");
    svg.setAttribute("fill", "currentColor");
    for (const d of cachedOutlinePaths) {
      const path = doc.createElementNS(SVG_NS, "path");
      path.setAttribute("d", d);
      svg.append(path);
    }
    span.append(svg);
    return span;
  }

  function summaryOf(details: Element): HTMLElement | null {
    return details.querySelector<HTMLElement>(":scope > .pinkie-process__summary");
  }

  function metaOf(details: Element): { text: string; stopped: boolean } {
    const sum = summaryOf(details);
    const meta = sum?.querySelector(".pinkie-process__meta");
    const raw = meta ? (meta.textContent ?? "").replace(/\s+/g, " ").trim() : "";
    const stopped = isStoppedText(raw);
    return {
      text: stopped
        ? raw
            .split("·")
            .map((x) => x.trim())
            .filter((x) => x && !isStoppedText(x))
            .join(" · ")
        : raw,
      stopped,
    };
  }

  function writeStatus(
    lab: HTMLElement,
    kind: string,
    text: string,
    right: string,
    mono: boolean,
    purpose = "",
  ): void {
    if (lab.dataset.kind !== kind) {
      lab.dataset.kind = kind;
    }
    const b = lab.querySelector("b");
    const span = lab.querySelector<HTMLElement>("span");
    const em = span?.querySelector("em");
    const i = lab.querySelector("i");
    if (!b || !span || !em || !i) {
      return;
    }
    const refiner = currentRefiner();
    lab.toggleAttribute("data-intent", Boolean(purpose));
    const partial =
      kind === "done" && lab.closest(".pinkie-process")?.hasAttribute("data-step-errors");
    lab.toggleAttribute("data-partial", Boolean(partial));
    const verb =
      (partial ? "有步骤未成功" : "") ||
      purpose ||
      (kind === "git" && refiner?.ing ? refiner.ing("git", text) : CLE_STAGE_VERB[kind]) ||
      CLE_STAGE_VERB.think;
    if (b.textContent !== verb) {
      writeLabel(b, verb);
      if (purpose && !isReducedMotion() && !doc.hidden) {
        b.animate?.(
          [
            { opacity: 0.5, filter: "blur(1px)" },
            { opacity: 1, filter: "none" },
          ],
          { duration: 190, easing: "ease-out" },
        );
      }
    }
    if (em.textContent !== text) {
      writeLabel(em, text);
    }
    span.toggleAttribute("data-mono", Boolean(mono && text));
    if (span.hidden !== !text) {
      span.hidden = !text;
    }
    if (i.textContent !== right) {
      writeLabel(i, right);
    }
  }

  function decorate(details: HTMLElement, tail?: HTMLElement): HTMLElement | null {
    const sum = summaryOf(details);
    if (!sum) {
      return null;
    }
    let glyphEl = sum.querySelector<HTMLElement>(":scope > .cle-glyph");
    if (!glyphEl) {
      glyphEl = staticGlyph();
      sum.prepend(glyphEl);
    }
    let lab = sum.querySelector<HTMLElement>(":scope > .cle-status");
    if (!lab) {
      lab = doc.createElement("span");
      lab.className = "cle-status";
      const b = doc.createElement("b");
      const span = doc.createElement("span");
      span.className = "cle-status__what";
      const em = doc.createElement("em");
      em.className = "cle-status__cmd";
      span.append(em);
      const i = doc.createElement("i");
      lab.append(b, span, i);
      glyphEl.after(lab);
    }
    if (details !== live && details !== finishing) {
      details.removeAttribute("data-cle-run");
      const m = metaOf(details);
      const images =
        details === (tail ?? lastCard())
          ? countPendingBackgroundImages(getChatMessages(), now())
          : 0;
      if (images > 0 && !m.stopped) {
        writeStatus(lab, "image", `已发起 ${images} 张 · 好了会自动发出来`, "", false);
      } else {
        writeStatus(lab, m.stopped ? "stopped" : "done", m.text, "", false);
      }
    }
    return sum;
  }

  function dropSpace(): void {
    spaceEpoch++;
    spaceLoading = false;
    if (space) {
      try {
        space.dispose();
      } catch {
        // Ignore WebGL cleanup errors.
      }
    }
    space = null;
    glyph?.remove();
    glyph = null;
  }

  function release(): void {
    if (!owner) {
      return;
    }
    const sum = summaryOf(owner);
    owner.removeAttribute("data-cle-active");
    if (glyph?.parentNode) {
      glyph.replaceWith(staticGlyph());
    } else if (sum && !sum.querySelector(":scope > .cle-glyph")) {
      sum.prepend(staticGlyph());
    }
    owner = null;
  }

  function attachGlyph(details: HTMLElement, liveGlyph: HTMLSpanElement): boolean {
    if (owner && owner !== details) {
      release();
    }
    const sum = decorate(details);
    if (!sum) {
      return false;
    }
    const old = sum.querySelector(":scope > .cle-glyph--static");
    if (old) {
      old.replaceWith(liveGlyph);
    } else if (liveGlyph.parentNode !== sum) {
      sum.prepend(liveGlyph);
    }
    owner = details;
    details.setAttribute("data-cle-active", "");
    return true;
  }

  function requestSpaceFor(details: HTMLElement): boolean {
    if (glyph && space) {
      return attachGlyph(details, glyph);
    }
    if (!canAnimate() || !spaceLoader) {
      return false;
    }
    if (spaceLoading) {
      return false;
    }
    const candidate = doc.createElement("span");
    candidate.className = "cle-glyph cle-glyph--live";
    const loaderOptions: CleSpaceFactoryOptions = {
      palette: "cle",
      count: 1100,
      size: 0.17,
      fitW: 10.2,
      fitH: 5.4,
      interactive: false,
      pixelRatio: options.pixelRatio,
      signature,
      doc,
      win,
    };

    const epoch = ++spaceEpoch;
    let result: Promise<CleSpaceInstance | null> | CleSpaceInstance | null;
    try {
      // The retained Product module captures the signature at evaluation time.
      // Finish loading it before importing/constructing the stage space.
      const signatureReady = quietController?.loadSignature?.();
      result = signatureReady
        ? Promise.resolve(signatureReady)
            .catch(() => undefined)
            .then(() => spaceLoader(candidate, loaderOptions))
        : spaceLoader(candidate, loaderOptions);
    } catch {
      return false;
    }

    if (!result) {
      return false;
    }

    if (!isPromiseLike(result)) {
      glyph = candidate;
      space = result;
      return attachGlyph(details, candidate);
    }

    spaceLoading = true;
    void Promise.resolve(result)
      .then((loaded) => {
        if (epoch !== spaceEpoch) {
          loaded?.dispose();
          return;
        }
        spaceLoading = false;
        if (!loaded || disposed || suspended || !canAnimate()) {
          loaded?.dispose();
          return;
        }
        // Lit may have replaced the card while Three was loading. Use the
        // connected owner at settlement, not the detached request-time card.
        if (live?.isConnected) {
          glyph = candidate;
          space = loaded;
          begin(live);
        } else if (finishing?.isConnected) {
          glyph = candidate;
          space = loaded;
          attachGlyph(finishing, candidate);
        } else {
          // The turn (including its finish hold) is already gone.
          loaded.dispose();
        }
      })
      .catch(() => {
        if (epoch === spaceEpoch) {
          spaceLoading = false;
        }
      });

    return false;
  }

  function status(
    details: HTMLElement,
    kind: string,
    text: string,
    right: string,
    mono: boolean,
    purpose = "",
  ): void {
    const sum = decorate(details);
    const lab = sum?.querySelector<HTMLElement>(":scope > .cle-status");
    if (lab) {
      writeStatus(lab, kind, text, right, mono, purpose);
    }
  }

  function domStep(details: HTMLElement): {
    kind: string;
    text: string;
    mono?: boolean;
    quick?: boolean;
  } {
    if (details.dataset.live !== "1") {
      return { kind: "reply", text: "" };
    }
    if (details.querySelector(".pinkie-thinking.is-live")) {
      return { kind: "think", text: "" };
    }
    const rows = details.querySelectorAll(".pinkie-process__rows .chat-tool-msg-summary");
    if (!rows.length) {
      return { kind: "think", text: "" };
    }
    const last = rows[rows.length - 1];
    const rec = sessionRecord(callIdOf(last));
    if (rec) {
      return { kind: rec.k, text: rec.t, mono: rec.m };
    }
    const names = last.querySelector(".chat-tool-msg-summary__names");
    return {
      kind: kindOfRow(last),
      text: names ? localizeToolDetailZh((names.textContent ?? "").replace(/\s+/g, " ")) : "",
    };
  }

  function markFocus(details: HTMLElement): void {
    let g: Element | null = details.closest(".chat-group");
    let anchor: Element | null = g;
    while (g?.previousElementSibling) {
      g = g.previousElementSibling;
      if (g.classList.contains("user")) {
        anchor = g;
        break;
      }
    }
    for (const node of doc.querySelectorAll("[data-cle-focus]")) {
      if (node !== anchor) {
        node.removeAttribute("data-cle-focus");
      }
    }
    if (anchor && !anchor.hasAttribute("data-cle-focus")) {
      anchor.setAttribute("data-cle-focus", "");
    }
  }

  // data-cle-live 让周围一起压暗。那是另一个特效，「减少动效」下照旧不出。
  function spotlight(details: HTMLElement): void {
    if (isReducedMotion()) {
      root.removeAttribute("data-cle-live");
      return;
    }
    root.setAttribute("data-cle-live", "");
    markFocus(details);
  }

  const onMotionChange = (): void => {
    const current = live?.isConnected ? live : finishing?.isConnected ? finishing : null;
    if (current && owner === current) {
      spotlight(current);
    }
  };

  function sync(): void {
    if (!live) {
      return;
    }
    const step = run.on ? run : domStep(live);
    if (space && owner === live) {
      space.set(step.kind, { quick: Boolean(step.quick) });
    }
    const id = steps.current?.id;
    const rec = sessionRecord(id);
    const purpose = cleanPurpose(rec?.purpose);
    if (purpose && rec) {
      const prefix =
        step.kind === "fail"
          ? "未成功 · "
          : step.kind === "ok"
            ? "已完成 · "
            : step.kind === "ask"
              ? "等你确认 · "
              : rec.ended !== undefined
                ? ""
                : "正在";
      status(
        live,
        step.kind,
        "",
        compactTime((rec.ended ?? now()) - rec.at),
        false,
        prefix + purpose,
      );
    } else {
      status(live, step.kind, step.text, formatDurationZh(now() - liveSince), Boolean(step.mono));
    }
  }

  function begin(details: HTMLElement): void {
    clearDoneTimer();
    if (finishing) {
      const prev = finishing;
      finishing = null;
      finishInfo = null;
      if (prev !== details) {
        decorate(prev);
      }
    }
    live = details;
    liveSince = liveSince || (run.on && run.since) || now();
    decorate(details);
    details.setAttribute("data-cle-run", "");
    if (requestSpaceFor(details)) {
      spotlight(details);
    }
    sync();
    clearTick();
    tickTimer = scheduleInterval(scan, 1000);
  }

  function showFinish(d: HTMLElement): void {
    const m = metaOf(d);
    const stepCount = d.querySelectorAll(".pinkie-process__rows .chat-tool-msg-summary").length;
    const isStopped = Boolean(finishInfo?.stopped);
    status(
      d,
      isStopped ? "stopped" : "done",
      m.text || (stepCount ? `${stepCount} 个步骤` : ""),
      m.text ? "" : (finishInfo?.took ?? ""),
      false,
    );
  }

  function endHold(): void {
    const f = finishing;
    finishing = null;
    finishInfo = null;
    root.removeAttribute("data-cle-live");
    release();
    if (isMetreNow() && !owner) {
      dropSpace();
    }
    if (f) {
      f.removeAttribute("data-cle-run");
      if (f.isConnected) {
        decorate(f);
      }
    }
  }

  function finish(): void {
    const d = live;
    if (!d) {
      return;
    }
    clearTick();
    live = null;
    const stopped = run.seen && !run.on ? run.stopped : metaOf(d).stopped;
    d.setAttribute("data-cle-ended", "");
    finishInfo = { stopped, took: liveSince ? formatDurationZh(now() - liveSince) : "" };
    liveSince = 0;
    finishing = d;
    showFinish(d);
    const animated = Boolean(space && owner === d) && !stopped;
    if (space && owner === d) {
      space.set(stopped ? "idle" : "done");
    }
    doneTimer = scheduleTimeout(endHold, animated ? doneHoldMs : 1200);
  }

  function adopt(twin: HTMLElement | null): void {
    if (!twin || twin === finishing) {
      return;
    }
    if (owner === finishing) {
      owner = null;
    }
    finishing = twin;
    twin.setAttribute("data-cle-run", "");
    twin.setAttribute("data-cle-ended", "");
    requestSpaceFor(twin);
    markFocus(twin);
    if (finishInfo && !finishInfo.stopped && metaOf(twin).stopped) {
      finishInfo.stopped = true;
      if (space && owner === twin) {
        space.set("idle");
      }
      clearDoneTimer();
      doneTimer = scheduleTimeout(endHold, 1200);
    }
    showFinish(twin);
  }

  const steps = createSteps(
    (step) => {
      Object.assign(run, step);
      schedule();
    },
    {
      now,
      later: scheduleTimeout,
      cancel: cancelTimeout,
    },
  );

  function resetSteps(): void {
    steps.reset();
    run.kind = "think";
    run.text = "";
    run.mono = false;
    run.quick = false;
  }

  function handleGatewayEvent(detail: CleGatewayEventDetail | null | undefined): void {
    const refiner = currentRefiner();
    const toolLabels = currentToolLabels();
    if (disposed) {
      return;
    }
    const name = detail?.event;
    const p = detail?.payload;
    if (!p) {
      return;
    }
    const key = syncSessionContext();
    if (
      (panes().length && !selectedPane()) ||
      (p.sessionKey && normalizeSessionKey(p.sessionKey) !== key)
    ) {
      return;
    }
    const d = p.data ?? {};
    if (name === "agent" || name === "session.tool") {
      const stream = p.stream;
      if (stream === "lifecycle") {
        if (d.phase === "start") {
          run.on = true;
          run.seen = true;
          run.since = now();
          run.stopped = false;
          run.quiet = 0;
          resetSteps();
          schedule();
        } else if (d.phase === "end" || d.phase === "error") {
          run.on = false;
          run.endedAt = now();
          run.stopped =
            d.aborted === true ||
            d.phase === "error" ||
            /abort|error/i.test(String(d.stopReason ?? ""));
          resetSteps();
          schedule();
        }
        return;
      }
      if (stream === "thinking" || stream === "assistant" || stream === "tool") {
        if (!run.on) {
          if (now() - run.endedAt < 3000) {
            return;
          }
          run.on = true;
          run.seen = true;
          run.since = now();
          run.stopped = false;
          run.quiet = 0;
          resetSteps();
        }
        if (stream === "tool") {
          const id = d.toolCallId ?? "";
          if (d.phase === "start") {
            const baseKind =
              kindOfToolCall(d.name, d.args, null, refiner) ||
              kindOfLabel(d.name, { toolLabels, toolKindRefine: refiner });
            const k = liveKind(baseKind, d.name, d.args);
            const a = formatToolArgText(d.name, d.args, d.meta);
            const previous = sessionRecord(id);
            if (
              previous?.session === key &&
              previous.at >= run.since &&
              previous.ended === undefined
            ) {
              return;
            }
            if (id) {
              const purpose = toolPurpose(normToolName(d.name), d.args, k);
              storedArgs[id] = {
                ...(purpose ? { purpose } : {}),
                session: key,
                k,
                t: a.text,
                m: a.mono,
                n: normToolName(d.name),
                at: now(),
              };
              saveArgs();
            }
            steps.start({
              id,
              kind: d.name === "ask_user" ? "ask" : k,
              text: a.text,
              mono: a.mono,
            });
          } else if (d.phase === "result") {
            const record = storedArgs[id];
            if (record && record.session === key && record.ended === undefined) {
              record.ended = now();
              record.failed = d.isError === true;
              saveArgs();
            }
            steps.finish(id, { failed: d.isError === true, ok: d.isError === false });
          }
        } else {
          steps.background(stream === "thinking" ? "think" : "reply");
        }
        return;
      }
      if (
        stream === "item" &&
        d.kind === "tool" &&
        d.phase === "start" &&
        d.toolCallId &&
        storedArgs[d.toolCallId] &&
        !storedArgs[d.toolCallId].t &&
        d.meta
      ) {
        storedArgs[d.toolCallId].t = localizeToolDetailZh(firstLine(d.meta));
        saveArgs();
      }
      return;
    }
    if (/^(?:exec|plugin)\.approval\.requested$/.test(String(name ?? ""))) {
      steps.start({ id: "approval", kind: "ask" });
      return;
    }
    if (/^(?:exec|plugin)\.approval\.resolved$/.test(String(name ?? ""))) {
      steps.finish("approval");
      return;
    }
    if (name === "chat" && (p.state === "aborted" || p.state === "error") && run.on) {
      run.on = false;
      run.endedAt = now();
      run.stopped = true;
      resetSteps();
      schedule();
    }
  }

  function handleToolTrace(detail: CleToolTraceEventDetail | null | undefined): void {
    const refiner = currentRefiner();
    if (disposed) {
      return;
    }
    const callId = detail?.callId;
    const trace = detail?.trace;
    if (!callId || !trace) {
      return;
    }
    const rec = storedArgs[callId];
    let k: string;
    let t = "";
    if (rec) {
      k = refiner?.refine
        ? refiner.refine(rec.k === "create" ? "write" : rec.k, rec.n ?? "", null, trace)
        : rec.k;
      if (k === rec.k) {
        return;
      }
    } else if (trace.created === true || trace.created === false) {
      k = trace.created ? "create" : "write";
      t = trace.name ?? "";
    } else if (trace.command) {
      k = (refiner?.ofCommand ? refiner.ofCommand(trace.command) : "") || "exec";
      t = trace.command;
    } else {
      for (const b of selectedScope().querySelectorAll(
        ".pinkie-process .chat-tool-msg-summary[data-tool-kind]",
      )) {
        if (callIdOf(b) === callId) {
          b.removeAttribute("data-tool-kind");
        }
      }
      schedule();
      return;
    }
    storedArgs[callId] = { ...(rec ?? { t, m: true, at: now() }), k };
    saveArgs();
    steps.refine(callId, k);
    schedule();
  }

  function handleSessionSelected(): void {
    lastContextKey = getSessionKey();
    openRuns.clear();
    pinkieResetOpenToolRuns();
    if (live) {
      live.removeAttribute("data-cle-run");
      live = null;
    }
    clearTick();
    clearDoneTimer();
    endHold();
    liveSince = 0;
    for (const node of doc.querySelectorAll("[data-cle-focus]")) {
      node.removeAttribute("data-cle-focus");
    }
    run.on = false;
    run.seen = false;
    run.since = 0;
    run.quiet = 0;
    resetSteps();
    schedule();
  }

  function argsOf(row: Element): { t: string; m: boolean } | null {
    const rec = sessionRecord(callIdOf(row));
    if (rec?.t) {
      return rec;
    }
    const names = row.querySelector(".chat-tool-msg-summary__names");
    return names
      ? { t: localizeToolDetailZh((names.textContent ?? "").replace(/\s+/g, " ")), m: false }
      : null;
  }

  function runLabelFromKinds(
    items: ReadonlyArray<{ kind: string; detail: string; id: string }>,
  ): string {
    const refiner = currentRefiner();
    const count: Record<string, number> = {};
    for (const item of items) {
      const k = item.kind || "exec";
      count[k] = (count[k] || 0) + 1;
    }
    const kinds = Object.keys(count);
    const said = kinds
      .slice(0, 2)
      .map((k) => {
        const one = count[k] === 1 ? items.find((r) => (r.kind || "exec") === k) : undefined;
        const rec = one ? sessionRecord(one.id) : undefined;
        const detail = rec?.t || (one?.detail ? localizeToolDetailZh(one.detail) : "");
        return formatDoneWord(k, count[k], detail, refiner);
      })
      .join("，");
    return kinds.length > 2 ? `${said}，共 ${items.length} 步` : said;
  }

  function runLabel(rows: Element[]): string {
    const refiner = currentRefiner();
    const count: Record<string, number> = {};
    for (const r of rows) {
      const k = r.getAttribute("data-tool-kind") || "exec";
      count[k] = (count[k] || 0) + 1;
    }
    const kinds = Object.keys(count);
    const said = kinds
      .slice(0, 2)
      .map((k) => {
        const one =
          count[k] === 1
            ? rows.find((r) => (r.getAttribute("data-tool-kind") || "exec") === k)
            : undefined;
        const a = one ? argsOf(one) : null;
        return formatDoneWord(k, count[k], a ? a.t : "", refiner);
      })
      .join("，");
    return kinds.length > 2 ? `${said}，共 ${rows.length} 步` : said;
  }

  function shapeRows(): void {
    const session = lastContextKey;
    const currentId = steps.current?.id;
    const current = currentId ? storedArgs[currentId] : undefined;
    const currentPurpose = current?.session === session ? cleanPurpose(current?.purpose) : "";
    for (const b of selectedScope().querySelectorAll(".pinkie-process .chat-tool-msg-summary")) {
      const id = callIdOf(b);
      const known = sessionRecord(id);
      if (known?.k) {
        if (b.getAttribute("data-tool-kind") !== known.k) {
          b.setAttribute("data-tool-kind", known.k);
        }
      } else if (!b.hasAttribute("data-tool-kind")) {
        b.setAttribute("data-tool-kind", kindOfRow(b));
      }
      if (known?.purpose && known.session === session) {
        const failed = known.failed || b.classList.contains("chat-tool-msg-summary--error");
        const elapsed = known.ended !== undefined ? compactTime(known.ended - known.at) : "";
        const label =
          (failed ? "未成功 · " : "") +
          cleanPurpose(known.purpose) +
          (elapsed ? " · " + elapsed : "");
        if (b.getAttribute("data-step-title") !== label) {
          b.setAttribute("data-step-title", label);
        }
        b.toggleAttribute("data-step-failed", Boolean(failed));
      } else if (b.hasAttribute("data-step-title")) {
        b.removeAttribute("data-step-title");
        b.removeAttribute("data-step-failed");
      }
      const existing = b.querySelector(":scope > .cle-args");
      if (existing && existing.textContent !== known?.t) {
        existing.remove();
      } else if (existing) {
        continue;
      }
      if (!known?.t) {
        continue;
      }
      const s = doc.createElement("span");
      s.className = "cle-args";
      if (known.m) {
        s.setAttribute("data-mono", "");
      }
      s.textContent = known.t;
      b.append(s);
    }

    for (const box of selectedScope().querySelectorAll<HTMLElement>(
      ".pinkie-process .pinkie-process__rows",
    )) {
      const card = box.closest<HTMLElement>("details.pinkie-process");
      const liveCard = Boolean(
        card && card.dataset.live === "1" && !card.hasAttribute("data-cle-ended"),
      );
      const kids = [...box.children].filter((g): g is HTMLElement =>
        g.classList.contains("chat-group"),
      );
      let enter = 0;
      for (const g of kids) {
        if (seenSteps.has(g)) {
          continue;
        }
        seenSteps.add(g);
        if (liveCard && box.dataset.cleSeen) {
          g.style.animationDelay = `${enter++ * 280}ms`;
          g.setAttribute("data-cle-enter", "");
        }
      }
      if (!box.dataset.cleSeen) {
        box.dataset.cleSeen = "1";
      }

      let currentKey = "";
      let hasFailures = false;
      const runs: HTMLElement[][] = [];
      let curRun: HTMLElement[] | null = null;
      for (const g of kids) {
        if (g.classList.contains("tool")) {
          if (!curRun) {
            curRun = [];
            runs.push(curRun);
          }
          curRun.push(g);
        } else {
          curRun = null;
        }
      }

      for (const list of runs) {
        const head = list[0] as HTMLElement & { pinkieVirtualRun?: VirtualToolRunMeta | null };
        const virtualRun = head.pinkieVirtualRun ?? null;
        const rows = list.flatMap((g) => [...g.querySelectorAll(".chat-tool-msg-summary")]);
        const key = virtualRun?.key || (rows[0] && callIdOf(rows[0])) || "";
        const open = openRuns.has(key) || pinkieToolRunIsOpen(key);
        const useVirtual = Boolean(virtualRun && virtualRun.members.length > 1 && !open);
        for (const g of list) {
          if (g.hasAttribute("data-cle-folded") === open) {
            g.toggleAttribute("data-cle-folded", !open);
          }
          if (g !== head && !g.hasAttribute("data-cle-member")) {
            g.setAttribute("data-cle-member", "");
          }
        }
        if (head.hasAttribute("data-cle-member")) {
          head.removeAttribute("data-cle-member");
        }
        let btn = head.querySelector<HTMLButtonElement>(":scope > .cle-run");
        if (!btn) {
          btn = doc.createElement("button");
          btn.type = "button";
          btn.className = "cle-run";
          const title = doc.createElement("b");
          const clearBump = () => title.parentElement?.removeAttribute("data-bump");
          title.addEventListener("animationend", clearBump);
          title.addEventListener("animationcancel", clearBump);
          btn.append(doc.createElement("i"), title, doc.createElement("span"));
          head.prepend(btn);
        }
        if (btn.dataset.key !== key) {
          btn.dataset.key = key;
        }
        if (btn.getAttribute("aria-expanded") !== String(open)) {
          btn.setAttribute("aria-expanded", String(open));
        }
        const vMembers = useVirtual ? virtualRun!.members : null;
        const lastVirtual = vMembers ? vMembers[vMembers.length - 1] : null;
        const lastRow = rows[rows.length - 1];
        const kind = lastVirtual
          ? sessionRecord(lastVirtual.id)?.k || lastVirtual.kind || "exec"
          : lastRow?.getAttribute("data-tool-kind") || "exec";
        if (btn.dataset.kind !== kind) {
          btn.dataset.kind = kind;
        }
        const a = lastVirtual
          ? sessionRecord(lastVirtual.id)?.t
            ? sessionRecord(lastVirtual.id)!
            : lastVirtual.detail
              ? { t: localizeToolDetailZh(lastVirtual.detail), m: false }
              : null
          : lastRow
            ? argsOf(lastRow)
            : null;
        // Resolve each row once. The time span of parallel calls is wall time,
        // never the sum of overlapping tool durations.
        let failures = 0,
          firstAt = Infinity,
          lastEnd = 0;
        let groupPurpose = "",
          hasCurrent = false,
          settled = vMembers ? vMembers.length > 0 : rows.length > 0;
        const totalRows = vMembers ? vMembers.length : rows.length;
        if (vMembers) {
          for (const member of vMembers) {
            const id = member.id;
            const rec = storedArgs[id];
            if (member.failed || rec?.failed) {
              failures++;
            }
            if (!rec || rec.session !== session) {
              settled = false;
              continue;
            }
            if (currentPurpose && id === currentId) {
              hasCurrent = true;
            }
            if (rec.purpose) {
              groupPurpose = rec.purpose;
            }
            if (rec.ended === undefined) {
              settled = false;
            } else {
              firstAt = Math.min(firstAt, rec.at);
              lastEnd = Math.max(lastEnd, rec.ended);
            }
          }
        } else {
          for (const row of rows) {
            const id = callIdOf(row);
            const rec = storedArgs[id];
            if (
              row.hasAttribute("data-step-failed") ||
              row.classList.contains("chat-tool-msg-summary--error")
            ) {
              failures++;
            }
            if (!rec || rec.session !== session) {
              settled = false;
              continue;
            }
            if (currentPurpose && id === currentId) {
              hasCurrent = true;
            }
            if (rec.purpose) {
              groupPurpose = rec.purpose;
            }
            if (rec.ended === undefined) {
              settled = false;
            } else {
              firstAt = Math.min(firstAt, rec.at);
              lastEnd = Math.max(lastEnd, rec.ended);
            }
          }
        }
        if (failures) {
          hasFailures = true;
        }
        const elapsed = settled ? compactTime(lastEnd - firstAt) : "";
        const summary = groupPurpose
          ? totalRows === 1
            ? cleanPurpose(groupPurpose)
            : totalRows + " 个步骤"
          : "";
        // Once the only group ends, let the existing turn summary expand it.
        const onlyGroup =
          !liveCard && Boolean(summary) && runs.length === 1 && kids.length === list.length;
        const hideCurrent = (hasCurrent || onlyGroup) && Boolean(key);
        if (hasCurrent || onlyGroup) {
          currentKey = key;
        }
        btn.toggleAttribute("data-current-step", hideCurrent);
        if (hideCurrent && btn.hasAttribute("data-bump")) {
          btn.removeAttribute("data-bump");
        }
        const text = summary ? elapsed : a ? a.t : "";
        btn.toggleAttribute("data-failed", failures > 0);
        btn.toggleAttribute("data-purpose", Boolean(summary));
        // Read/exec retain their separate filename/command chips. The localized
        // search wording and other headings still join their textual detail.
        const runTitle = vMembers
          ? runLabelFromKinds(
              vMembers.map((m) => ({
                id: m.id,
                kind: sessionRecord(m.id)?.k || m.kind || "exec",
                detail: m.detail,
              })),
            )
          : runLabel(rows);
        const base =
          summary || (text && kind !== "read" && kind !== "exec" ? `${runTitle}：` : runTitle);
        const label = failures ? base + " · " + failures + " 步未成功" : base;
        const b = btn.querySelector("b");
        if (b && b.textContent !== label) {
          // Coalesce rapid count changes without forcing layout to restart the animation.
          if (
            b.textContent &&
            liveCard &&
            !hideCurrent &&
            !isReducedMotion() &&
            !btn.hasAttribute("data-bump")
          ) {
            btn.setAttribute("data-bump", "");
          }
          writeLabel(b, label);
        }
        const span = btn.querySelector<HTMLElement>("span");
        if (span) {
          if (span.textContent !== text) {
            writeLabel(span, text);
          }
          span.toggleAttribute("data-mono", !summary && Boolean(a?.m));
        }
        const active = liveCard && list[list.length - 1] === kids[kids.length - 1];
        if (btn.hasAttribute("data-active") !== active) {
          btn.toggleAttribute("data-active", active);
        }
      }
      card?.toggleAttribute("data-step-errors", hasFailures);
      if (card && (currentKey || card.hasAttribute("data-open-key"))) {
        const sum = summaryOf(card);
        if (currentKey) {
          if (card.dataset.openKey !== currentKey) {
            card.dataset.openKey = currentKey;
          }
          const expanded = String(openRuns.has(currentKey));
          if (sum && sum.getAttribute("aria-expanded") !== expanded) {
            sum.setAttribute("aria-expanded", expanded);
          }
        } else {
          card.removeAttribute("data-open-key");
          sum?.removeAttribute("aria-expanded");
        }
      }
    }
  }

  function scan(): void {
    clearScanTimer();
    if (disposed) {
      return;
    }
    syncSessionContext();
    shapeRows();
    const snapshot = cards();
    const tail = snapshot[snapshot.length - 1];
    for (const card of snapshot) {
      decorate(card, tail);
    }
    if (owner && glyph && !glyph.isConnected && owner.isConnected) {
      const sum = summaryOf(owner);
      const st = sum?.querySelector(":scope > .cle-glyph--static");
      if (st) {
        st.replaceWith(glyph);
      } else if (sum) {
        sum.prepend(glyph);
      }
    }
    const tc = turnCard();
    if (run.on) {
      if (!busy() && !(tc && tc.dataset.live === "1")) {
        if (!run.quiet) {
          run.quiet = now();
        } else if (now() - run.quiet > 5000) {
          run.on = false;
          run.endedAt = now();
          run.stopped = metaOf(tc ?? tail ?? doc.body).stopped;
        }
      } else {
        run.quiet = 0;
      }
    }
    const domLive = Boolean(
      tc && tc.dataset.live === "1" && busy() && !tc.hasAttribute("data-cle-ended"),
    );
    const running = run.on || (domLive && (!run.seen || now() - run.endedAt > 2500));
    if (running && tc) {
      if (tc !== live) {
        begin(tc);
      } else {
        sync();
      }
    } else if (running && live && !live.isConnected) {
      // 卡片正被重绘，等新卡片出现
    } else if (!running && live) {
      finish();
    }
    if (finishing && !finishing.isConnected) {
      adopt(tc ?? tail ?? null);
    }
    if (root.hasAttribute("data-cle-live")) {
      const current = live?.isConnected ? live : finishing?.isConnected ? finishing : null;
      if (current) {
        markFocus(current);
      }
    }
  }

  function schedule(): void {
    if (disposed || scanTimer !== undefined) {
      return;
    }
    scanTimer = scheduleTimeout(() => {
      scanTimer = undefined;
      scan();
    }, scanDelayMs);
  }

  const onGatewayDomEvent = (event: Event): void => {
    const custom = event as CustomEvent<CleGatewayEventDetail>;
    handleGatewayEvent(custom.detail);
  };

  const onToolTraceDomEvent = (event: Event): void => {
    const custom = event as CustomEvent<CleToolTraceEventDetail>;
    handleToolTrace(custom.detail);
  };

  const onSessionSelectedDomEvent = (): void => {
    handleSessionSelected();
  };

  const onDocumentClick = (event: Event): void => {
    const target = event.target as Element | null;
    if (!target || typeof target.closest !== "function") {
      return;
    }
    const btn = target.closest<HTMLElement>(".cle-run");
    if (btn) {
      event.preventDefault();
      event.stopPropagation();
      const key = btn.dataset.key ?? "";
      const nextOpen = !(openRuns.has(key) || pinkieToolRunIsOpen(key));
      if (nextOpen) {
        openRuns.add(key);
      } else {
        openRuns.delete(key);
      }
      pinkieSetToolRunOpen(key, nextOpen, btn);
      shapeRows();
      schedule();
      return;
    }
    const sum = target.closest(".pinkie-process > .pinkie-process__summary");
    if (sum?.querySelector(".cle-status")) {
      event.preventDefault();
      const key = sum.parentElement?.dataset.openKey;
      if (key) {
        const nextOpen = !(openRuns.has(key) || pinkieToolRunIsOpen(key));
        if (nextOpen) {
          openRuns.add(key);
        } else {
          openRuns.delete(key);
        }
        pinkieSetToolRunOpen(key, nextOpen, sum);
        shapeRows();
        schedule();
      }
    }
  };

  function suspend(): void {
    if (suspended && !isMetreNow()) {
      return;
    }
    // Metre quiet releases idle WebGL, but unlike a full suspension it permits
    // the next active turn to acquire its signature until the final hold ends.
    suspended = !isMetreNow();
    root.removeAttribute("data-cle-live");
    release();
    dropSpace();
  }

  function resume(): void {
    if (!suspended || disposed) {
      return;
    }
    suspended = false;
    if (live?.isConnected) {
      if (requestSpaceFor(live)) {
        spotlight(live);
      }
      sync();
    }
  }

  function start(): void {
    if (started || disposed) {
      return;
    }
    started = true;
    win.addEventListener("pinkie:gateway-event", onGatewayDomEvent);
    win.addEventListener("pinkie:tool-trace", onToolTraceDomEvent);
    win.addEventListener("pinkie:session-selected", onSessionSelectedDomEvent);
    win.addEventListener("pinkie:motion-change", onMotionChange);
    doc.addEventListener("click", onDocumentClick, true);

    if (quietController) {
      const unsub = quietController.register("cle-space", { suspend, resume });
      quietUnregister = typeof unsub === "function" ? unsub : null;
    }

    if (pendingImagePollMs > 0) {
      pollTimer = scheduleInterval(() => {
        const card = lastCard();
        if (card && card !== live && card !== finishing) {
          decorate(card, card);
        }
      }, pendingImagePollMs);
    }

    if (
      options.eagerLoadSpace !== false &&
      !isMetreNow() &&
      !root.hasAttribute("data-laolao-splash-metre") &&
      canAnimate()
    ) {
      void Promise.resolve(quietController?.loadSignature?.()).catch(() => undefined);
    }

    scan();
  }

  function dispose(): void {
    if (disposed) {
      return;
    }
    disposed = true;
    if (started) {
      started = false;
      win.removeEventListener("pinkie:gateway-event", onGatewayDomEvent);
      win.removeEventListener("pinkie:tool-trace", onToolTraceDomEvent);
      win.removeEventListener("pinkie:session-selected", onSessionSelectedDomEvent);
      win.removeEventListener("pinkie:motion-change", onMotionChange);
      doc.removeEventListener("click", onDocumentClick, true);
    }
    if (quietUnregister) {
      quietUnregister();
      quietUnregister = null;
    } else {
      quietController?.unregister?.("cle-space");
    }
    clearTick();
    clearDoneTimer();
    clearScanTimer();
    clearPollTimer();
    if (argsTimer !== undefined) {
      cancelTimeout(argsTimer);
      argsTimer = undefined;
    }
    if (live) {
      live.removeAttribute("data-cle-run");
      live = null;
    }
    if (finishing) {
      finishing.removeAttribute("data-cle-run");
      finishing = null;
    }
    finishInfo = null;
    liveSince = 0;
    root.removeAttribute("data-cle-live");
    for (const node of doc.querySelectorAll("[data-cle-focus]")) {
      node.removeAttribute("data-cle-focus");
    }
    release();
    dropSpace();
    resetSteps();
  }

  return {
    start,
    scan,
    schedule,
    handleGatewayEvent,
    handleToolTrace,
    handleSessionSelected,
    suspend,
    resume,
    dispose,
    canAnimate,
    get run() {
      return run;
    },
    get steps() {
      return steps;
    },
    get space() {
      return space;
    },
    get args() {
      return storedArgs;
    },
    get started() {
      return started;
    },
    get suspended() {
      return suspended;
    },
    get disposed() {
      return disposed;
    },
  };
}
