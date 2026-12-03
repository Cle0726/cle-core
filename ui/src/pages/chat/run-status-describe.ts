// Control UI pure run-status descriptor (K6-10).
// The one-line run status above the composer is decided by a pure function:
// the same input always produces the same words. No DOM, no CSS, no storage,
// no globals; the tool-kind table that used to be read from the page is an
// optional injection parameter instead.

export type RunStatusPhraseKey =
  | "thinking"
  | "working"
  | "writing"
  | "asking"
  | "done"
  | "stopped"
  | "interrupted";

export type RunStatusToolKind =
  | "create"
  | "write"
  | "delete"
  | "move"
  | "install"
  | "build"
  | "git"
  | "download"
  | "view"
  | "shot"
  | "dispatch"
  | "wait"
  | "review"
  | "manage"
  | "models"
  | "memory";

export type RunStatusSticker =
  | "thinking"
  | "working"
  | "writing"
  | "asking"
  | "done"
  | "oops"
  | "idle"
  | "error"
  | "stopped";

export type RunStatusTone = "run" | "idle" | "warn" | "ask" | "stop" | "done" | "slow";

export type RunStatusKind =
  | "run"
  | "review"
  | "fix"
  | "remedy"
  | "alt"
  | "recheck"
  | "trial"
  | "bg"
  | "steps"
  | "wait"
  | "plain"
  | "ask"
  | "offline"
  | "offline-idle"
  | "interrupted"
  | "stopped"
  | "done"
  | "idle";

export type RunStatusActionId = "stop" | "skip" | "answer";

export type RunStatusAction = {
  id: RunStatusActionId;
  label: string;
};

export type RunStatusView = {
  visible: boolean;
  text: string;
  meta: string;
  sticker: RunStatusSticker;
  tone: RunStatusTone;
  actions: RunStatusAction[];
  kind: RunStatusKind | "";
  slow: boolean;
};

export type RunStatusAsk = {
  text?: string;
};

export type RunStatusLive = {
  active?: boolean;
  state?: string;
  startedAt?: number;
  runId?: string;
  ask?: RunStatusAsk | null;
  bg?: { startedAt?: number } | null;
  tool?: string;
  toolName?: string;
  lastEventAt?: number;
};

export type RunStatusPlanItem = {
  id?: string;
  text?: string;
  status?: string;
};

export type RunStatusPlan = {
  items?: readonly RunStatusPlanItem[] | null;
} | null;

export type RunStatusWorkflowStage = {
  label?: string;
  used?: boolean;
};

export type RunStatusWorkflow = {
  stages?: readonly RunStatusWorkflowStage[] | null;
};

export type RunStatusGatewayStatus = {
  active?: boolean;
  runId?: string;
  phase?: string;
  missing?: readonly string[] | null;
  continuations?: { tier?: number } | null;
  review?: { phase?: string } | null;
  workflow?: RunStatusWorkflow | null;
};

export type RunStatusConnection = {
  online?: boolean;
  attempt?: number;
};

export type RunStatusEnded = {
  outcome?: string;
  at?: number;
  ms?: number;
};

export type RunStatusDurations = Readonly<Record<string, readonly number[] | undefined>>;

export type RunStatusInput = {
  now?: number;
  live?: RunStatusLive | null;
  status?: RunStatusGatewayStatus | null;
  conn?: RunStatusConnection | null;
  ended?: RunStatusEnded | null;
  plan?: RunStatusPlan;
  durations?: RunStatusDurations | null;
  phaseSince?: number;
  phaseKind?: string | null;
  metre?: boolean;
};

export type RunStatusStep = {
  text: string;
  label: string;
};

export type RunStatusRole = {
  kind: RunStatusKind;
  label: string;
  sticker: RunStatusSticker;
};

export type OfflineSnapshot = {
  key?: string;
  runId?: string;
  startedAt?: number;
};

export type UnpackedOfflineSnapshot = {
  key: string;
  runId: string;
  startedAt: number;
};

// ---------- words ----------

export const PHRASE = {
  thinking: "碧琪在动小脑瓜…",
  working: "碧琪在抛气球干活…",
  writing: "碧琪在比划着回你…",
  asking: "碧琪在等你点头…",
  done: "完成啦！",
  stopped: "这一轮停下来了",
  interrupted: "这一轮中断了",
} as const satisfies Record<RunStatusPhraseKey, string>;

// Which kind of work is running. A plain "working" run still stays hidden
// (the process card already says it); wait / review are Metre-wide states.
export const TOOL_PHRASE = {
  create: "碧琪在创建文件…",
  write: "碧琪在写入文件…",
  delete: "碧琪在删除文件…",
  move: "碧琪在移动文件…",
  install: "碧琪在安装依赖…",
  build: "碧琪在构建…",
  git: "碧琪在跑 git…",
  download: "碧琪在下载…",
  view: "碧琪在看图片…",
  shot: "碧琪在截图…",
  dispatch: "碧琪在派发子会话…",
  wait: "在等子会话做完",
  review: "在验收子会话交回来的活",
  manage: "碧琪在整理会话…",
  models: "碧琪在看可用模型…",
  memory: "在翻项目记忆…",
} as const satisfies Record<RunStatusToolKind, string>;

// Metre: plain wording, no Pinkie voice.
export const METRE_PHRASE = {
  thinking: "思考中",
  working: "在处理",
  writing: "正在回复",
  asking: "等你确认",
  done: "完成",
  stopped: "已停下",
  interrupted: "这一轮中断了",
} as const satisfies Record<RunStatusPhraseKey, string>;

// Tools without a classified kind get a plain word from their tool name.
export const METRE_TOOL_WORD: readonly (readonly [RegExp, string])[] = [
  [
    /^(?:read|workbench_read|code_search|code_refs|code_check|grep|glob|ls|find|pinkie_session_list|learning_library|clekk_memory)$/,
    "正在读取",
  ],
  [/^(?:web_search|web_fetch|pinkie_search|browser|app_browser|web_gpt_activity)$/, "正在搜索"],
  [/^(?:web_gpt)$/, "在请网页 GPT 帮忙"],
  [/^(?:write|edit|apply_patch|code_edit|multi_edit)$/, "正在修改"],
  [/^(?:exec|bash|process|run_tests)$/, "正在执行命令"],
  [/^(?:computer|computer_flow)$/, "正在操作电脑"],
  [/^(?:pinkie_session_message)$/, "在给子会话发消息"],
  [/^(?:plan_update)$/, "在更新计划"],
];

export const RUN_KINDS: ReadonlySet<string> = new Set(["wait", "review"]);
export const USUAL_KINDS: ReadonlySet<string> = new Set([
  "review",
  "fix",
  "alt",
  "recheck",
  "trial",
  "remedy",
  "bg",
]);
export const SKIPPABLE: ReadonlySet<string> = new Set([
  "review",
  "fix",
  "alt",
  "recheck",
  "trial",
  "remedy",
]);

export const KEEP = 20;
export const SLOW_FACTOR = 3;
export const SHOW_DONE_MS = 4000;
export const SHOW_STOPPED_MS = 6000;
// "Interrupted": this round never finished and the backend is not running it
// (gateway restart, lost events, a model that never answers). Stay for 5 min.
export const SHOW_INTERRUPTED_MS = 5 * 60_000;
// A run is active but has been quiet for 30s: ask the native session record.
export const QUIET_CHECK_MS = 30_000;
// Offline snapshots survive a page reload only for this long.
export const OFFLINE_MAX_MS = 15 * 60_000;
export const OFFLINE_SESSION = /^agent:(?:main|project|thinking|learning|unrestricted|metre):/;

// Roles behind "do it another way" (the backend gap text carries the role).
export const ROLE_TEXT: readonly (readonly [RegExp, RunStatusKind, string, RunStatusSticker])[] = [
  [/独立起草|求解|起草/, "alt", "另做一版对照", "working"],
  [/看图审稿|批评|真实验证|审稿|仲裁/, "review", "审稿员在打开成品核对", "thinking"],
  [/独立复算|复算/, "recheck", "另算一遍核对数字", "working"],
  [/用户视角试用|试用/, "trial", "换成你的视角试一遍", "working"],
];

// Which step to redo: keep only the short, readable part.
export const REMEDY: readonly (readonly [RegExp, string])[] = [
  [/手机宽度/, "手机宽度截图"],
  [/测试/, "改完跑一遍测试"],
  [/页面.*截图|截图.*页面/, "截图看改完的页面"],
  [/运行起来|启动或运行|真的打开或运行/, "真的运行看一眼"],
  [/抽帧/, "抽帧看成片"],
  [/时长|文件大小/, "核对成片时长"],
  [/页面图片|转成图片|交出去的文件/, "打开交付文件核对"],
  [/程序算|计算输出|验算/, "用程序验算数字"],
  [/图表|图片/, "打开图片看一眼"],
  [/再跑一次/, "修完再跑一遍"],
  [/复现/, "先把问题复现出来"],
  [/公开地址/, "从外面打开网址"],
  [/dry-run|测试文件夹/, "先试跑一次"],
  [/定时|常驻/, "确认定时任务登记上了"],
  [/尺寸和分辨率/, "核对印刷尺寸"],
  [/检测或版本/, "跑一下电脑检测"],
  [/来源/, "再找一个来源核对"],
  [/验证证据/, "亲手验证一遍"],
  [/没交代结果/, "把结果说清楚"],
];

// ---------- time ----------

export function duration(ms: number): string {
  const seconds = Math.max(1, Math.round(ms / 1000));
  if (seconds < 60) {
    return `${seconds} 秒`;
  }
  const minutes = Math.floor(seconds / 60);
  const rest = seconds % 60;
  if (minutes < 60) {
    return rest ? `${minutes} 分 ${rest} 秒` : `${minutes} 分钟`;
  }
  const hours = Math.floor(minutes / 60);
  const mins = minutes % 60;
  return mins ? `${hours} 小时 ${mins} 分` : `${hours} 小时`;
}

export function roughly(ms: number): string {
  return ms >= 60_000 ? duration(Math.round(ms / 60_000) * 60_000) : duration(ms);
}

export function median(list: unknown): number {
  const values = (Array.isArray(list) ? list : [])
    .filter((value) => Number.isFinite(value) && value > 0)
    .toSorted((a, b) => a - b);
  if (!values.length) {
    return 0;
  }
  const mid = values.length >> 1;
  return values.length % 2 ? values[mid] : (values[mid - 1] + values[mid]) / 2;
}

export function recordDuration(
  durations: RunStatusDurations | null | undefined,
  kind: string | null | undefined,
  ms: number,
): Record<string, readonly number[]> {
  const next = { ...durations } as Record<string, readonly number[]>;
  if (!kind || !(ms > 0)) {
    return next;
  }
  const previous = next[kind];
  next[kind] = [...(Array.isArray(previous) ? previous : []), Math.round(ms)].slice(-KEEP);
  return next;
}

export function layoutFor(width: unknown): "dot" | "bar" {
  return Number(width) < 520 ? "dot" : "bar";
}

// ---------- word lookups ----------

export function roleOf(missing: readonly string[] | null | undefined): RunStatusRole | null {
  for (const text of missing || []) {
    for (const [pattern, kind, label, sticker] of ROLE_TEXT) {
      if (pattern.test(String(text))) {
        return { kind, label, sticker };
      }
    }
  }
  return null;
}

export function remedyOf(missing: readonly string[] | null | undefined): string {
  for (const text of missing || []) {
    if (ROLE_TEXT.some(([pattern]) => pattern.test(String(text)))) {
      continue;
    }
    for (const [pattern, label] of REMEDY) {
      if (pattern.test(String(text))) {
        return label;
      }
    }
  }
  return (missing || []).length ? "漏掉的一步" : "";
}

export function stepsOf<T>(
  items: readonly T[] | null | undefined,
  labelOf: (item: T) => unknown,
  doneOf: (item: T) => boolean,
): RunStatusStep | null {
  if (!items || !Array.isArray(items) || items.length < 2) {
    return null;
  }
  let index = items.findIndex(
    (item) => (item as unknown as { status?: string }).status === "in_progress",
  );
  if (index < 0) {
    index = items.findIndex((item) => !doneOf(item));
  }
  if (index < 0) {
    return null;
  }
  const label = String(labelOf(items[index]) || "").trim();
  return {
    text: `在做第 ${index + 1} 步，共 ${items.length} 步${label ? "：" + label : ""}`,
    label,
  };
}

export function metreToolWord(name: unknown): string {
  return (METRE_TOOL_WORD.find(([re]) => re.test(String(name || ""))) || [null, ""])[1];
}

export function metreToolPhrase(
  kind: string | null | undefined,
  toolKindIng?: Readonly<Record<string, string>>,
): string {
  if (kind === "wait") {
    return "在等子会话";
  }
  if (kind === "review") {
    return "在验收";
  }
  return (kind ? toolKindIng?.[kind] : undefined) || "";
}

// ---------- one line for one moment ----------

function runStateOf(value: unknown): "thinking" | "working" | "writing" {
  return value === "thinking" || value === "working" || value === "writing" ? value : "thinking";
}

function toolPhraseOf(
  kind: string | undefined,
  metre: boolean,
  toolKindIng?: Readonly<Record<string, string>>,
): string {
  if (metre) {
    return metreToolPhrase(kind, toolKindIng);
  }
  if (kind === undefined) {
    return "";
  }
  const table: Readonly<Record<string, string>> = TOOL_PHRASE;
  return table[kind] ?? "";
}

/**
 * One line for one moment. Pure: input -> {visible, text, meta, sticker, tone, actions, kind, slow}.
 * `toolKindIng` is the optional replacement for the old `window.__pinkieToolKind.ING` lookup.
 */
export function describeRunStatus(
  input: RunStatusInput = {},
  toolKindIng?: Readonly<Record<string, string>>,
): RunStatusView {
  const now = Number(input.now) || Date.now();
  const live: RunStatusLive = input.live || {};
  const status: RunStatusGatewayStatus | null = input.status || null;
  const conn: RunStatusConnection = input.conn || { online: true, attempt: 0 };
  const ended: RunStatusEnded | null = input.ended || null;
  const active = Boolean(live.active || status?.active);
  const hidden: RunStatusView = {
    visible: false,
    text: "",
    meta: "",
    sticker: "thinking",
    tone: "run",
    actions: [],
    kind: "",
    slow: false,
  };
  const elapsed = live.startedAt ? `已用 ${duration(now - live.startedAt)}` : "";
  const metre = Boolean(input.metre);
  const P: Record<RunStatusPhraseKey, string> = metre ? METRE_PHRASE : PHRASE;
  // Metre keeps the bar around (the cat is always there); idle is cat + memory chip only.
  const idle: RunStatusView = metre
    ? { ...hidden, visible: true, kind: "idle", tone: "idle", sticker: "idle" }
    : hidden;

  const justEnded =
    ended &&
    now - Number(ended.at || 0) <=
      (ended.outcome === "interrupted" ? SHOW_INTERRUPTED_MS : SHOW_STOPPED_MS);
  if (conn.online === false) {
    if (!active && !justEnded) {
      return metre ? { ...idle, kind: "offline-idle", sticker: "stopped" } : hidden;
    }
    return {
      ...hidden,
      visible: true,
      kind: "offline",
      tone: "warn",
      sticker: "oops",
      text: `连接断了，正在重连（第 ${Math.max(1, Number(conn.attempt) || 1)} 次）`,
      meta: elapsed,
    };
  }
  if (active && (live.state === "asking" || live.ask)) {
    return {
      ...hidden,
      visible: true,
      kind: "ask",
      tone: "ask",
      sticker: "asking",
      text: String(live.ask?.text || "").trim() || P.asking,
      meta: elapsed,
      actions: [{ id: "answer", label: "去确认" }],
    };
  }
  if (!active) {
    if (!ended) {
      return idle;
    }
    if (ended.outcome === "interrupted") {
      if (now - Number(ended.at || 0) > SHOW_INTERRUPTED_MS) {
        return idle;
      }
      const at = stepsOf(
        input.plan?.items,
        (item) => item.text,
        (item) => item.status === "completed",
      );
      return {
        ...hidden,
        visible: true,
        kind: "interrupted",
        tone: "stop",
        sticker: metre ? "error" : "oops",
        text: at ? `${P.interrupted}，停在${at.text.replace(/^在做/, "")}` : P.interrupted,
        meta: "后端已经不在跑了，发一句「继续」可以接着做",
      };
    }
    const stopped = ended.outcome === "stopped" || ended.outcome === "error";
    if (ended.outcome !== "done" && !stopped) {
      return idle;
    }
    if (now - Number(ended.at || 0) > (stopped ? SHOW_STOPPED_MS : SHOW_DONE_MS)) {
      return idle;
    }
    // "Done" is already in the process card; only stop / error linger briefly.
    // Metre's cat still blooms, so Metre keeps it.
    if (!stopped && !metre) {
      return hidden;
    }
    return {
      ...hidden,
      visible: true,
      kind: stopped ? "stopped" : "done",
      tone: stopped ? "stop" : "done",
      sticker: stopped ? (metre && ended.outcome === "error" ? "error" : "oops") : "done",
      text: stopped ? P.stopped : P.done,
      meta: ended.ms ? `用了 ${duration(ended.ms)}` : "",
    };
  }

  let kind: RunStatusKind;
  let text: string;
  let sticker: RunStatusSticker;
  const review = status?.review?.phase || "";
  const role = ["working", "dispatching"].includes(status?.phase ?? "")
    ? roleOf(status?.missing)
    : null;
  const continued = Number(status?.continuations?.tier) > 0;
  const planSteps = stepsOf(
    input.plan?.items,
    (item) => item.text,
    (item) => item.status === "completed",
  );
  const stageSteps = stepsOf(
    status?.workflow?.stages,
    (stage) => stage.label,
    (stage) => Boolean(stage.used),
  );
  if (review === "reviewing") {
    kind = "review";
    text = "审稿员在打开成品核对";
    sticker = "thinking";
  } else if (review === "fixing") {
    kind = "fix";
    text = "照审稿意见在修改";
    sticker = "working";
  } else if (continued && (status?.missing || []).length && remedyOf(status?.missing)) {
    kind = "remedy";
    text = "补做：" + remedyOf(status?.missing);
    sticker = "working";
  } else if (role) {
    kind = role.kind;
    text = role.label;
    sticker = role.sticker;
  } else if (live.bg?.startedAt) {
    kind = "bg";
    text = `等后台命令（已跑 ${duration(now - live.bg.startedAt)}）`;
    sticker = "working";
  } else if (planSteps) {
    kind = "steps";
    text = planSteps.text;
    sticker = live.state === "writing" ? "writing" : "working";
  } else if (stageSteps && status?.workflow) {
    kind = "steps";
    text = stageSteps.text;
    sticker = "working";
  } else if (live.tool !== undefined && RUN_KINDS.has(live.tool)) {
    kind = live.tool === "wait" ? "wait" : "review";
    text = toolPhraseOf(live.tool, metre, toolKindIng);
    sticker = live.tool === "wait" ? "thinking" : "working";
  } else if (live.state === "working" && toolPhraseOf(live.tool, metre, toolKindIng)) {
    text = toolPhraseOf(live.tool, metre, toolKindIng);
    sticker = "working";
    kind = "plain";
  } else if (metre && live.state === "working" && metreToolWord(live.toolName)) {
    text = metreToolWord(live.toolName);
    sticker = "working";
    kind = "plain";
  } else {
    const state = runStateOf(live.state);
    text = P[state];
    sticker = state;
    kind = "plain";
  }

  const actions: RunStatusAction[] = [{ id: "stop", label: "停下" }];
  const usual =
    USUAL_KINDS.has(kind) && (input.durations?.[kind] || []).length >= 3
      ? median(input.durations?.[kind])
      : 0;
  const phaseFor =
    input.phaseSince && (input.phaseKind == null || input.phaseKind === kind)
      ? now - input.phaseSince
      : 0;
  const meta = [elapsed, usual ? `平时约 ${roughly(usual)}` : ""].filter(Boolean).join(" · ");
  if (usual && phaseFor > usual * SLOW_FACTOR) {
    if (SKIPPABLE.has(kind)) {
      actions.push({ id: "skip", label: "不等审稿，先交" });
    }
    return {
      visible: true,
      kind,
      slow: true,
      tone: "slow",
      sticker,
      text: "比平时久，还在跑",
      meta: [text, `这一步 ${duration(phaseFor)}`].join(" · "),
      actions,
    };
  }
  // Thinking / working / writing is already shown by the process card; don't repeat it.
  if (kind === "plain") {
    return metre
      ? { visible: true, kind, slow: false, tone: "run", sticker, text, meta, actions }
      : { ...hidden, kind, sticker, text, meta };
  }
  return { visible: true, kind, slow: false, tone: "run", sticker, text, meta, actions };
}

// The old injection exposed this model as `describe`; keep the alias.
export { describeRunStatus as describe };

// ---------- offline snapshot (page reload while the gateway is down) ----------

export function packOffline(snapshot: OfflineSnapshot, now: number = Date.now()): string {
  return JSON.stringify({
    key: String(snapshot.key || ""),
    runId: String(snapshot.runId || ""),
    startedAt: Number(snapshot.startedAt) || 0,
    at: now,
  });
}

export function unpackOffline(
  raw: unknown,
  now: number = Date.now(),
): UnpackedOfflineSnapshot | null {
  let value: unknown;
  try {
    value = JSON.parse(String(raw));
  } catch {
    return null;
  }
  if (!value || typeof value !== "object") {
    return null;
  }
  const record = value as Record<string, unknown>;
  if (!OFFLINE_SESSION.test(String(record.key || ""))) {
    return null;
  }
  if (!(now - Number(record.at) < OFFLINE_MAX_MS)) {
    return null;
  }
  return {
    key: String(record.key),
    runId: String(record.runId || ""),
    startedAt: Number(record.startedAt) || 0,
  };
}
