/**
 * K6-19: tool-kind classification and status words, ported verbatim from
 * super-pinkie `laolao-tool-kind.js` (224 lines). Pure logic only: no DOM,
 * no observers, no globals. The `rowCallId` DOM resolver is deliberately
 * excluded; the host owns DOM lookups.
 */
// PLAN 2.8 表里的新类别（顺序即表的顺序）
export const KINDS = [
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
];

// 进行中
export const ING = {
  create: "正在创建",
  write: "正在写入",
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
};
export const GIT_ING = {
  commit: "正在提交",
  push: "正在推送",
  pull: "正在拉取",
  fetch: "正在拉取",
};

// 完成后（what：文件名 / 命令 / 模式名；没有就只说动作）
export const DONE = {
  create: (what: string) => (what ? "创建了 " + what : "创建了文件"),
  write: (what: string) => (what ? "写入了 " + what : "写入了文件"),
  delete: (what: string) => (what ? "删除了 " + what : "删除了文件"),
  move: (what: string) => (what ? "移动了 " + what : "移动了文件"),
  install: (what: string) => (what ? "安装了 " + what : "装好了依赖"),
  build: () => "构建完成",
  git: (what: string, sub: string) =>
    sub === "push"
      ? "已推送"
      : sub === "pull" || sub === "fetch"
        ? "已拉取"
        : what
          ? "已提交 " + what
          : "已提交",
  download: (what: string) => (what ? "下载了 " + what : "下载了文件"),
  view: (what: string) => (what ? "看了 " + what : "看了图片"),
  shot: () => "截了一张图",
  dispatch: (what: string) => (what ? "派给了 " + what : "派出了一个子会话"),
  wait: () => "等子会话",
  review: () => "验收了",
  manage: () => "整理了会话",
  models: () => "看了可用模型",
  memory: () => "翻了项目记忆",
};

export const IMAGE_EXT = /\.(?:png|jpe?g|gif|webp|bmp|heic|avif|tiff?)$/i;
export const baseName = (p: unknown): string =>
  String(p || "")
    .replace(/[\\/]+$/, "")
    .split(/[\\/]/)
    .pop() || "";

/* ── 命令 ── */
// 取命令开头的程序名和后面的词。只做最浅的切分：跳过 sudo、环境变量赋值、`cd 目录 &&`、PowerShell 的 & 调用。
export function words(cmd: unknown): { prog: string; rest: string[] } {
  let s = String(cmd || "")
    .trim()
    .split(/\r?\n/)[0];
  for (let i = 0; i < 3; i++) {
    const m = /^(?:cd|Set-Location|pushd|sl)\s+(?:"[^"]*"|'[^']*'|\S+)\s*(?:&&|;|\|\|)\s*/i.exec(s);
    if (!m) {
      break;
    }
    s = s.slice(m[0].length);
  }
  const parts = s.match(/"[^"]*"|'[^']*'|\S+/g) || [];
  while (
    parts.length &&
    (/^(?:sudo|doas|time|nohup|exec|env|command|&|call|cmd(?:\.exe)?|\/c)$/i.test(parts[0] ?? "") ||
      /^[A-Za-z_][\w]*=/.test(parts[0] ?? ""))
  ) {
    parts.shift();
  }
  const prog = (parts[0] || "").replace(/^["']|["']$/g, "");
  return {
    prog: baseName(prog)
      .replace(/\.(?:exe|cmd|bat|ps1)$/i, "")
      .toLowerCase(),
    rest: parts.slice(1).map((w) => w.replace(/^["']|["']$/g, "")),
  };
}
const lower = (list: string[]): string[] => list.map((w) => w.toLowerCase());

const DELETE = new Set([
  "rm",
  "rmdir",
  "del",
  "erase",
  "rd",
  "remove-item",
  "ri",
  "trash",
  "unlink",
  "shred",
]);
const MOVE = new Set(["mv", "move", "ren", "rename", "move-item", "mi", "rename-item", "rni"]);
const INSTALLERS = new Set([
  "npm",
  "pnpm",
  "yarn",
  "bun",
  "pip",
  "pip3",
  "pipx",
  "uv",
  "brew",
  "winget",
  "choco",
  "scoop",
  "apt",
  "apt-get",
  "cargo",
  "gem",
  "go",
  "conda",
  "poetry",
  "install-module",
  "install-package",
]);
const INSTALL_VERB = new Set(["install", "i", "add", "ci"]);
const BUILDERS = new Set([
  "make",
  "cmake",
  "ninja",
  "msbuild",
  "tsc",
  "webpack",
  "xcodebuild",
  "gradle",
  "gradlew",
  "mvn",
]);
const BUILD_VERB = new Set(["build", "assemble", "compile", "package"]);

/** 命令归哪一类；判定不了返回 ''。git 另带 sub（commit / push / pull / fetch）。 */
export function ofCommand(cmd: unknown): string {
  const { prog, rest } = words(cmd);
  if (!prog) {
    return "";
  }
  const args = lower(rest);
  const sub = args.find((w) => !w.startsWith("-")) || "";
  if (DELETE.has(prog)) {
    return "delete";
  }
  if (MOVE.has(prog)) {
    return "move";
  }
  if (prog === "git") {
    return ["commit", "push", "pull", "fetch"].includes(sub) ? "git" : "";
  }
  if (/^install-(?:module|package)$/.test(prog)) {
    return "install";
  }
  if (prog === "go") {
    return sub === "build" ? "build" : sub === "install" || sub === "get" ? "install" : "";
  }
  if (prog === "cargo") {
    return sub === "build" ? "build" : sub === "install" || sub === "add" ? "install" : "";
  }
  if (INSTALLERS.has(prog)) {
    if (INSTALL_VERB.has(sub) || (prog === "apt-get" && sub === "install")) {
      return "install";
    }
    if (
      (prog === "npm" || prog === "pnpm" || prog === "yarn" || prog === "bun") &&
      (sub === "build" ||
        (sub === "run" && /^build(?::|$)/.test(args[args.indexOf("run") + 1] || "")))
    ) {
      return "build";
    }
    if (prog === "yarn" && !sub) {
      return "install";
    }
    return "";
  }
  if (BUILDERS.has(prog)) {
    return "build";
  }
  if (
    prog === "dotnet" ||
    prog === "swift" ||
    prog === "vite" ||
    prog === "next" ||
    prog === "docker"
  ) {
    return BUILD_VERB.has(sub) ? "build" : "";
  }
  if (prog === "wget" || prog === "start-bitstransfer") {
    return "download";
  }
  if (prog === "curl" || prog === "curl.exe") {
    return rest.some((w) => /^-(?:[a-z]*[oO][a-z]*)$|^--output$|^--remote-name/.test(w))
      ? "download"
      : "";
  }
  if (
    prog === "invoke-webrequest" ||
    prog === "iwr" ||
    prog === "invoke-restmethod" ||
    prog === "irm"
  ) {
    return args.some((w) => /^-outf(?:ile)?$/.test(w)) ? "download" : "";
  }
  return "";
}
export function gitSub(cmd: unknown): string {
  const { prog, rest } = words(cmd);
  if (prog !== "git") {
    return "";
  }
  const sub = lower(rest).find((w) => !w.startsWith("-")) || "";
  return Object.hasOwn(GIT_ING, sub) ? sub : "";
}

/* ── 一次工具调用 ── */
const norm = (s: unknown): string =>
  String(s || "")
    .trim()
    .toLowerCase()
    .replace(/[\s.-]+/g, "_");
const pathOf = (a: Record<string, unknown>): unknown =>
  a && (a.path || a.file_path || a.filePath || a.file);
export const isImagePath = (p: unknown): boolean =>
  typeof p === "string" && IMAGE_EXT.test(p.trim());
/**
 * base：调用方原来的类别（read / write / exec / image / browse / computer / session …）。
 * trace：后端带回来的这一次调用的记录 {created, images}；没有就不猜。
 * 返回细分后的类别；没有更细的说法就原样返回 base。
 */
export function refine(base: string, name: unknown, args: unknown, trace?: unknown): string {
  const n = norm(name);
  const a: Record<string, unknown> =
    args && typeof args === "object" ? (args as Record<string, unknown>) : {};
  if (n === "pinkie_session_start") {
    return "dispatch";
  }
  if (n === "pinkie_sessions") {
    return "manage";
  }
  if (n === "pinkie_models" || n === "pinkie_model_capability") {
    return "models";
  }
  if (n === "metre_memory") {
    return "memory";
  }
  if (n === "image") {
    return "view";
  }
  if (
    (n === "browser" || n === "computer" || n === "computer_flow" || n === "app_browser") &&
    /screenshot|snapshot_image|capture/i.test(String(a.action || a.kind || ""))
  ) {
    return "shot";
  }
  if (n === "read" || n === "workbench_read") {
    if (
      isImagePath(pathOf(a)) ||
      (trace &&
        typeof trace === "object" &&
        "images" in trace &&
        Array.isArray((trace as Record<string, unknown>).images) &&
        (trace as { images: unknown[] }).images.length)
    ) {
      return "view";
    }
    return base;
  }
  if (n === "write" || base === "write") {
    if (trace && typeof trace === "object" && (trace as Record<string, unknown>).created === true) {
      return "create";
    }
    return base;
  }
  if (base === "exec" && (a.command || a.cmd)) {
    return ofCommand(a.command || a.cmd) || base;
  }
  return base;
}

/** 进行中的动作词；git 按子命令说「提交 / 推送 / 拉取」。 */
export function ing(kind: string, args?: unknown): string {
  if (kind === "git") {
    const a: Record<string, unknown> =
      args && typeof args === "object" ? (args as Record<string, unknown>) : {};
    const sub = gitSub(a.command || a.cmd || (typeof args === "string" ? args : ""));
    return (GIT_ING as Record<string, string>)[sub] || ING.git;
  }
  return (ING as Record<string, string>)[kind] || "";
}

/** 完成后的一句；what 是参数原文（命令 / 路径），这里只取文件名。 */
export function done(kind: string, what?: unknown): string {
  const fn = (DONE as Record<string, (...args: string[]) => string>)[kind];
  if (!fn) {
    return "";
  }
  const text = String(what || "").trim();
  if (kind === "git") {
    return fn("", gitSub(text));
  }
  if (kind === "dispatch" || kind === "install") {
    return fn(text.length > 40 ? "" : text);
  }
  if (kind === "delete" || kind === "move" || kind === "download") {
    // 命令：取最后一个像路径的词
    const parts = text.match(/"[^"]*"|'[^']*'|\S+/g) || [];
    const last = parts
      .slice(1)
      .toReversed()
      .find((w) => !w.startsWith("-"));
    return fn(last ? baseName(last.replace(/^["']|["']$/g, "")) : "");
  }
  return fn(baseName(text.replace(/:\d+(?:–\d+)?$/, "")));
}

/** Metre 一轮的整体状态（不是某个工具）：被汇报叫醒 → 验收；结束时还有子会话在跑 → 等。 */
export function runKind(state?: unknown): string {
  const s = (state && typeof state === "object" ? state : {}) as {
    metre?: boolean;
    woken?: boolean;
    ended?: boolean;
    childrenRunning?: number;
  };
  if (!s.metre) {
    return "";
  }
  if (s.woken) {
    return "review";
  }
  if (s.ended && (s.childrenRunning ?? 0) > 0) {
    return "wait";
  }
  return "";
}
