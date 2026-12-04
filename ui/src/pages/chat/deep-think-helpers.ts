// Control UI deep-think helpers: pure tier, status and work-panel view models.
// Extracted from the Pinkie deep-think injection (laolao-deep-think.js); no DOM,
// no CSS, no window.__* globals. Asset paths are resolved through a caller-supplied
// resolver so the browser-specific window.__pinkieAsset lookup stays outside.

export const DEEP_THINK_PHASE_LABELS: Readonly<Record<string, string>> = Object.freeze({
  planning: "正在规划",
  dispatching: "正在分配",
  working: "协作处理中",
  coordinating: "正在整理结果",
  waiting: "等待下一批",
  summarizing: "全部完成，正在汇总",
  done: "本轮协作已完成",
  stopped: "本轮协作已停止",
});

/** The finished banner stays visible for this long after a run ends. */
export const DEEP_THINK_ENDED_WINDOW_MS = 12_000;

/** The background work panel lingers this long after its last activity. */
export const DEEP_THINK_WORK_RECENT_WINDOW_MS = 20_000;

export type DeepThinkTierId = "base" | "boost" | "full" | "marathon";

export type DeepThinkTier = {
  readonly id: DeepThinkTierId;
  readonly label: string;
  readonly numeral: string;
  readonly artPath: string;
  readonly motionPath: string;
  readonly short: string;
  readonly desc: string;
};

// 四档预设：文案和 docs/DEEP-THINK-TIERS.md、skills/deep-think/SKILL.md、运行单一致（2026-11-02 按活儿种类改版）
export const DEEP_THINK_TIERS: readonly DeepThinkTier[] = Object.freeze<DeepThinkTier[]>([
  {
    id: "base",
    label: "基础档",
    numeral: "Ⅰ",
    artPath: "/laolao-deep-think-base.png",
    motionPath: "/laolao-deep-think-base.webm",
    short: "按活儿种类走对的做法",
    desc: "先认清是哪种活，照这种活的打法做；简单问题直接答",
  },
  {
    id: "boost",
    label: "加强档",
    numeral: "Ⅱ",
    artPath: "/laolao-deep-think-boost.png",
    motionPath: "/laolao-deep-think-boost.webm",
    short: "说做完，就要有真凭据",
    desc: "每种活都要拿到它该有的证据才算完成：网页要打开看过、PPT 要看过交出去的文件、数据要重算过；拿不到就照实说",
  },
  {
    id: "full",
    label: "全开档",
    numeral: "Ⅲ",
    artPath: "/laolao-deep-think-full.png",
    motionPath: "/laolao-deep-think-full.webm",
    short: "多做几版，挑出最好的",
    desc: "难题、取舍、设计、文案、点子会独立做出几版再比较；审稿员会打开成品挑毛病，每条都要有证据",
  },
  {
    id: "marathon",
    label: "长跑档",
    numeral: "Ⅳ",
    artPath: "/laolao-deep-think-marathon.png",
    motionPath: "/laolao-deep-think-marathon.webm",
    short: "写好计划，一直做到完",
    desc: "先写计划和验收清单，按里程碑一个个做、一个个验，中断了也能接着跑，最后再整体打磨一轮",
  },
]);

/** Resolve a tier asset path, optionally through the host asset resolver. */
export function resolveTierAsset(
  path: string,
  resolver?: ((path: string) => string) | null,
): string {
  return typeof resolver === "function" ? resolver(path) : path;
}

export function findDeepThinkTier(id: unknown): DeepThinkTier | undefined {
  return DEEP_THINK_TIERS.find((tier) => tier.id === id);
}

/** A stored or reported tier id, or "" when it is not one of the four tiers. */
export function normalizeDeepThinkTier(value: unknown): DeepThinkTierId | "" {
  const tier = findDeepThinkTier(value);
  return tier ? tier.id : "";
}

export function deepThinkStorageKey(sessionKey: unknown): string {
  return `laolao:deep-think-tier:${sessionKey || "default"}`;
}

export type DeepThinkWorkflowStage = {
  label?: unknown;
  used?: unknown;
};

export type DeepThinkWorkflow = {
  kindLabel?: unknown;
  label?: unknown;
  stages?: unknown;
};

export type DeepThinkRoleInput = {
  role?: unknown;
  label?: unknown;
  completed?: unknown;
  required?: unknown;
  pending?: unknown;
};

export type DeepThinkRoleRow = {
  key: string;
  label: string;
  value: string;
};

export type DeepThinkRoleRows = {
  rows: DeepThinkRoleRow[];
  retryNotice: string | null;
};

/**
 * Project the role details list from the deep-think status payload.
 * Mirrors renderRoleDetails: workflow kind (first), route (omitted when it equals
 * the kind label), stages (used / pending, "无" when empty), one row per role and
 * the optional retry notice.
 */
export function buildDeepThinkRoleRows(
  roles: unknown,
  failedChildren: unknown,
  workflow: DeepThinkWorkflow | null | undefined,
): DeepThinkRoleRows {
  const rows: DeepThinkRoleRow[] = [];
  const byKey = new Map<string, DeepThinkRoleRow>();
  const setRow = (key: string, label: string, value: string) => {
    const existing = byKey.get(key);
    if (existing) {
      existing.label = label;
      existing.value = value;
      return;
    }
    const row = { key, label, value };
    byKey.set(key, row);
    rows.push(row);
  };

  // 活儿种类（网页、PPT、视频……）：和流程名一样时只显示一行，不重复。
  const kindText = String(workflow?.kindLabel || "");
  if (kindText) {
    setRow("workflow-kind", "活儿种类", kindText);
  }
  if (workflow?.label && workflow.label !== kindText) {
    setRow("workflow-route", "本次流程", String(workflow.label));
  }
  if (workflow?.label) {
    const stages = Array.isArray(workflow.stages) ? workflow.stages : [];
    const stageLabel = (stage: unknown): string => {
      const label = (stage as DeepThinkWorkflowStage | null | undefined)?.label;
      return label == null ? "" : String(label);
    };
    const used = stages
      .filter((stage) => (stage as DeepThinkWorkflowStage | null | undefined)?.used)
      .map(stageLabel);
    const pending = stages
      .filter((stage) => !(stage as DeepThinkWorkflowStage | null | undefined)?.used)
      .map(stageLabel);
    setRow(
      "workflow-stages",
      "已用 / 待用",
      (used.join("、") || "无") + " / " + (pending.join("、") || "无"),
    );
  }

  const list = Array.isArray(roles) ? roles : [];
  for (const raw of list) {
    const role = (raw ?? {}) as DeepThinkRoleInput;
    const key = String(role.role || role.label || "协作");
    const label = String(role.label || role.role || "协作");
    const completed = Math.min(Number(role.completed) || 0, Number(role.required) || 0);
    const required = Number(role.required) || 0;
    const pending = role.pending ? ` · ${String(role.pending)} 进行中` : "";
    setRow(key, label, `${completed}/${required}${pending}`);
  }

  const retryNotice = failedChildren ? `${String(failedChildren)} 项已自动补位重试` : null;
  return { rows, retryNotice };
}

export type DeepThinkStatus = {
  active?: unknown;
  complete?: unknown;
  endedAt?: unknown;
  phase?: unknown;
  tier?: unknown;
  required?: unknown;
  completed?: unknown;
  pending?: unknown;
  reserved?: unknown;
  spawned?: unknown;
  failedChildren?: unknown;
  roles?: unknown;
  workflow?: DeepThinkWorkflow | null;
};

export type DeepThinkStatusView = {
  /** A just-finished run keeps its banner for 12 seconds. */
  endedRecently: boolean;
  visible: boolean;
  isActive: boolean;
  phase: string;
  phaseLabel: string;
  required: number;
  completed: number;
  /** pending + reserved */
  underway: number;
  /** completed / required rounded to three decimals; 0 when required is 0. */
  progress: number;
  countLabel: string;
};

function lookupLabel(labels: Readonly<Record<string, string>>, key: unknown): string | undefined {
  if (typeof key !== "string") {
    return undefined;
  }
  const label = (labels as Record<string, string | undefined>)[key];
  return typeof label === "string" ? label : undefined;
}

function statusPhaseLabel(phase: unknown): string {
  return lookupLabel(DEEP_THINK_PHASE_LABELS, phase) ?? "协作处理中";
}

/** Pure renderStatus projection: visibility, phase, clamped counts and labels. */
export function computeDeepThinkStatusView(
  status: DeepThinkStatus | null | undefined = {},
  nowMs: number = Date.now(),
): DeepThinkStatusView {
  const source = status ?? {};
  const endedRecently = Boolean(
    source.complete &&
    source.endedAt &&
    nowMs - Number(source.endedAt) < DEEP_THINK_ENDED_WINDOW_MS,
  );
  const isActive = Boolean(source.active && !source.complete);
  const required = Math.max(0, Number(source.required) || 0);
  const completed = Math.min(required || Infinity, Math.max(0, Number(source.completed) || 0));
  const underway = Math.max(0, (Number(source.pending) || 0) + (Number(source.reserved) || 0));
  const progress = required ? Math.round((completed / required) * 1000) / 1000 : 0;

  let countLabel = required
    ? `${completed}/${required}${underway ? ` · ${underway} 项进行中` : ""}`
    : `${Number(source.spawned) || 0} 项协作`;
  const workflow = source.workflow || null;
  if (workflow?.label) {
    countLabel = required
      ? `${String(workflow.label)} · ${completed}/${required}${underway ? ` · ${underway} 项进行中` : ""}`
      : String(workflow.label);
  }

  const phase = String(source.phase || "working");
  return {
    endedRecently,
    visible: Boolean(source.active || endedRecently),
    isActive,
    phase,
    phaseLabel: statusPhaseLabel(source.phase),
    required,
    completed,
    underway,
    progress,
    countLabel,
  };
}

// ---------- background work panel (pure projections) ----------

export const DEEP_THINK_WORK_PHASE_LABELS: Readonly<Record<string, string>> = Object.freeze({
  armed: "正在准备推演",
  answering: "碧琪在回答",
  reviewing: "正在批评与核对",
  fixing: "按批评修改中",
  passed: "核对通过",
  fixed: "已按批评修正",
  unresolved: "仍有问题，回复里已说明",
  unchecked: "这次没核对成",
  skipped: "这次没核对",
});

export const DEEP_THINK_WORK_LEVELS: Readonly<Record<string, string>> = Object.freeze({
  medium: "Medium",
  high: "High",
  xhigh: "XHigh",
  adaptive: "Adaptive",
  max: "Max",
  ultra: "Ultra",
  boost: "加强档",
  full: "全开档",
  marathon: "长跑档",
});

export const DEEP_THINK_ACTIVE_REVIEW_PHASES: ReadonlySet<string> = new Set([
  "armed",
  "answering",
  "reviewing",
  "fixing",
]);

export const DEEP_THINK_MODE_AGENTS: Readonly<Record<string, string>> = Object.freeze({
  chat: "main",
  project: "project",
  thinking: "thinking",
  learning: "learning",
  unrestricted: "unrestricted",
  metre: "metre",
});

/** The review phase headline label; "answering" depends on the current mode. */
export function deepThinkWorkPhaseLabel(phase: unknown, mode: unknown = "chat"): string {
  if (phase === "answering") {
    return mode === "metre" ? "正在回答" : "碧琪在回答";
  }
  return lookupLabel(DEEP_THINK_WORK_PHASE_LABELS, phase) ?? "";
}

/** Mode implied by a routed session key; unknown keys fall back to chat. */
export function deepThinkModeFromSessionKey(sessionKey: unknown): string {
  const key = String(sessionKey || "");
  if (key.startsWith("agent:project:")) {
    return "project";
  }
  if (key.startsWith("agent:thinking:")) {
    return "thinking";
  }
  if (key.startsWith("agent:learning:")) {
    return "learning";
  }
  if (key.startsWith("agent:unrestricted:")) {
    return "unrestricted";
  }
  if (key.startsWith("agent:metre:")) {
    return "metre";
  }
  if (key.startsWith("agent:main:")) {
    return "chat";
  }
  return "chat";
}

/**
 * workSessionKey: only the active session whose agent matches the current mode
 * owns the work panel; everything else returns "".
 */
export function deepThinkWorkSessionKey(sessionKey: unknown, mode: unknown): string {
  const key = String(sessionKey ?? "");
  const agent = /^agent:([^:]+):/.exec(key)?.[1];
  const modeAgent = DEEP_THINK_MODE_AGENTS[String(mode ?? "")];
  return agent && agent === modeAgent ? key : "";
}

/** m:ss clock, rounded to whole seconds and clamped at zero. */
export function deepThinkClock(ms: unknown): string {
  const seconds = Math.max(0, Math.round(Number(ms) / 1000));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

export type DeepThinkWorkRow = {
  key: string;
  kind: "job" | "child" | "bg";
  id: unknown;
  state: unknown;
  title: unknown;
  model: unknown;
  summary: unknown;
  startedAt: unknown;
  endedAt: unknown;
  hasOutput: unknown;
};

export type DeepThinkWorkStatus = {
  reasoning?: unknown;
  tier?: unknown;
  background?: unknown;
};

type AnyRecord = Record<string, unknown>;

function asRecord(value: unknown): AnyRecord | null {
  return typeof value === "object" && value !== null ? (value as AnyRecord) : null;
}

function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

/** Flatten reasoning jobs, tier children and background commands into rows. */
export function deepThinkWorkRows(
  status: DeepThinkWorkStatus | null | undefined,
  mode: unknown = "chat",
): DeepThinkWorkRow[] {
  const root = asRecord(status);
  const rows: DeepThinkWorkRow[] = [];
  const reasoning = asRecord(root?.reasoning);
  for (const raw of asArray(reasoning?.jobs)) {
    const job = asRecord(raw) ?? {};
    rows.push({
      key: `job:${job.id}`,
      kind: "job",
      id: job.id,
      state: job.state,
      title: job.label || "协作",
      model: job.model,
      summary: job.summary,
      startedAt: job.startedAt,
      endedAt: job.endedAt,
      hasOutput: job.hasOutput,
    });
  }
  const tier = asRecord(root?.tier);
  for (const raw of asArray(tier?.children)) {
    const child = asRecord(raw) ?? {};
    rows.push({
      key: `child:${child.id}`,
      kind: "child",
      id: child.id,
      state: child.state,
      title: child.roleLabel || "协作",
      model: child.model,
      summary: child.summary || (child.state === "running" ? "进行中…" : ""),
      startedAt: child.startedAt,
      endedAt: child.endedAt,
      hasOutput: child.hasOutput,
    });
  }
  for (const raw of asArray(root?.background)) {
    const bg = asRecord(raw) ?? {};
    rows.push({
      key: `bg:${bg.id}`,
      kind: "bg",
      id: bg.id,
      state: bg.state === "running" ? "running" : "done",
      title: "后台命令",
      model: "",
      summary:
        bg.state === "running"
          ? bg.command
          : `${bg.command}${bg.woke ? (mode === "metre" ? " · 已接着做" : " · 已叫醒碧琪") : ""}`,
      startedAt: bg.startedAt,
      endedAt: bg.endedAt,
      hasOutput: false,
    });
  }
  return rows;
}

/** One-line work panel headline: review phase, tier phase, or background count. */
export function deepThinkWorkHeadline(
  status: DeepThinkWorkStatus | null | undefined,
  rows: readonly DeepThinkWorkRow[],
  mode: unknown = "chat",
): string {
  const root = asRecord(status);
  const review = asRecord(root?.reasoning) ?? {};
  const level = lookupLabel(DEEP_THINK_WORK_LEVELS, review.level) || review.level || "";
  const phase = review.phase;
  const phaseLabel = phase ? deepThinkWorkPhaseLabel(phase, mode) : "";
  if (phase && phaseLabel) {
    const round = phase === "fixing" && review.round ? ` · 第 ${review.round} 轮` : "";
    return `${level ? String(level) + " · " : ""}${phaseLabel}${round}`;
  }
  const tier = asRecord(root?.tier);
  if (tier?.active) {
    return lookupLabel(DEEP_THINK_PHASE_LABELS, tier.phase) ?? "协作处理中";
  }
  const running = rows.filter((row) => row.kind === "bg" && row.state === "running").length;
  if (running) {
    return `后台命令 · ${running} 个在跑`;
  }
  return "后台工作已完成";
}

export type DeepThinkWorkViewInput = {
  /** Last moment the panel was active (0 before any activity). */
  lastActiveAt?: number;
  expanded?: boolean;
};

export type DeepThinkWorkView = {
  rows: DeepThinkWorkRow[];
  active: boolean;
  endedAt: number;
  lastActiveAt: number;
  recent: boolean;
  visible: boolean;
  doneCount: number;
  totalCount: number;
  countLabel: string;
  startedAt: number | null;
  timeLabel: string;
  iconState: "running" | "done" | "failed";
  headline: string;
};

/** Pure renderWork projection: activity, visibility, counts and clock. */
export function computeDeepThinkWorkView(
  status: DeepThinkWorkStatus | null | undefined,
  nowMs: number = Date.now(),
  state: DeepThinkWorkViewInput = {},
  mode: unknown = "chat",
): DeepThinkWorkView {
  const root = asRecord(status);
  const rows = deepThinkWorkRows(status, mode);
  const review = asRecord(root?.reasoning) ?? {};
  const tier = asRecord(root?.tier);
  const running = rows.some((row) => row.state === "running");
  const active =
    running ||
    DEEP_THINK_ACTIVE_REVIEW_PHASES.has(review.phase as string) ||
    Boolean(tier?.active && !tier.complete);
  const lastActiveAt = active ? nowMs : Number(state.lastActiveAt) || 0;
  const endedAt = Math.max(
    0,
    Number(review.updatedAt) || 0,
    Number(tier?.endedAt) || 0,
    ...rows.map((row) => Number(row.endedAt) || 0),
  );
  const recent = nowMs - Math.max(lastActiveAt, endedAt) < DEEP_THINK_WORK_RECENT_WINDOW_MS;
  const visible = (rows.length > 0 || active) && (active || recent || Boolean(state.expanded));
  const doneCount = rows.filter((row) => row.state !== "running").length;
  const totalCount = rows.length;
  const started = rows
    .filter((row) => row.state === "running")
    .map((row) => row.startedAt)
    .filter(Boolean);
  const startedAt = started.length ? Math.min(...(started as number[])) : null;
  const iconState = active
    ? "running"
    : rows.some((row) => row.state === "failed") && !rows.some((row) => row.state === "done")
      ? "failed"
      : "done";
  return {
    rows,
    active,
    endedAt,
    lastActiveAt,
    recent,
    visible,
    doneCount,
    totalCount,
    countLabel: rows.length ? `${doneCount}/${rows.length}` : "",
    startedAt,
    timeLabel: startedAt == null ? "" : deepThinkClock(nowMs - startedAt),
    iconState,
    headline: deepThinkWorkHeadline(status, rows, mode),
  };
}

// ---------- native session wiring (K6-7c) ----------
// The deep-think RPCs (pinkie.deepThink.*) live in the super-pinkie gateway
// plugin, not here. So the native Control UI derives the same tier vocabulary
// and status view from the session row it already has (thinkingLevel / status).

/** Native session fields the adapter reads; a subset of GatewaySessionRow. */
export type DeepThinkSessionLike = {
  thinkingLevel?: unknown;
  reasoningLevel?: unknown;
  status?: unknown;
  hasActiveRun?: unknown;
  activeRunIds?: readonly unknown[];
};

/**
 * Map a session's reasoning effort onto the four presets. Off/settled/unknown
 * map to "" so callers can skip the badge without inventing a tier.
 */
export function sessionDeepThinkTier(
  session: DeepThinkSessionLike | null | undefined,
): DeepThinkTierId | "" {
  const direct =
    normalizeDeepThinkTier(session?.thinkingLevel) ||
    normalizeDeepThinkTier(session?.reasoningLevel);
  if (direct) {
    return direct;
  }
  const level = String(session?.thinkingLevel ?? session?.reasoningLevel ?? "")
    .trim()
    .toLowerCase();
  switch (level) {
    case "low":
      return "base";
    case "adaptive":
    case "medium":
      return "boost";
    case "high":
    case "xhigh":
      return "full";
    case "max":
    case "ultra":
      return "marathon";
    default:
      return "";
  }
}

function sessionIsRunning(session: DeepThinkSessionLike | null | undefined): boolean {
  if (session?.status === "running" || session?.hasActiveRun === true) {
    return true;
  }
  return Array.isArray(session?.activeRunIds) && session.activeRunIds.length > 0;
}

/**
 * Project a native session row into the deep-think status view (same phase,
 * progress and count label as the injection banner). A row that is not running
 * is never active and never shows the 12-second ended banner.
 */
export function sessionDeepThinkStatusView(
  session: DeepThinkSessionLike | null | undefined,
  nowMs: number = Date.now(),
): DeepThinkStatusView {
  const tier = sessionDeepThinkTier(session);
  const active = sessionIsRunning(session);
  const view = computeDeepThinkStatusView(
    active
      ? {
          active: true,
          complete: false,
          phase: "working",
          tier: tier || undefined,
          required: 0,
          completed: 0,
        }
      : {},
    nowMs,
  );
  if (!active) {
    return { ...view, isActive: false, visible: false };
  }
  const tierLabel = tier ? findDeepThinkTier(tier)?.label : "";
  return {
    ...view,
    countLabel: tierLabel ? `${tierLabel} · ${view.countLabel}` : view.countLabel,
  };
}
