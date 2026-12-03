// Control UI chat module implements context usage estimation, compaction state and copy.
// Pure, browser-safe logic only: no DOM reads or writes, no CSS, no globals.

export const COMPACTION_STATE_PREFIX = "laolao.context-compaction.v1:";
export const COMPACTION_COMPLETE_MS = 10_000;
export const COMPACTION_MAX_AGE_MS = 15 * 60_000;

const COMPACTABLE_SESSION_KEY = /^agent:(main|project|thinking|learning|unrestricted|metre):/;
const ACTIVE_COMPACTION_PHASES = ["active", "retrying"] as const;
const TERMINAL_COMPACTION_PHASES = ["complete", "skipped", "failed"] as const;

export type CompactionPhase = "active" | "retrying" | "complete" | "skipped" | "failed";
export type CompactionSource = "manual" | "automatic";

export type CompactionState = {
  phase: CompactionPhase;
  source?: CompactionSource | string;
  runId?: string;
  startedAt: number;
  completedAt?: number;
  beforeTokens?: number | null;
  beforeCount?: number | null;
  afterTokens?: number | null;
  message?: string;
};

export type CompactionBudget = {
  window: number;
  threshold: number;
  triggerRatio: number;
};

export type ContextCapacity = {
  used: number;
  limit: number;
  percent: number;
  approximate: boolean;
  compactionBudget: CompactionBudget | null;
};

export type ContextSessionLike = {
  totalTokens?: number | null;
  contextTokens?: number | null;
  totalTokensFresh?: boolean | null;
  hasActiveRun?: boolean;
  compactionCount?: number | null;
  pinkieCompactionBudget?: {
    window?: unknown;
    threshold?: unknown;
    triggerRatio?: unknown;
  } | null;
  pinkieContextBreakdown?: ContextBreakdown | null;
};

export type ContextDefaults = {
  contextTokens?: number | null;
};

export type ContextBreakdown = {
  tools?: unknown;
  rules?: unknown;
  files?: unknown;
  skills?: unknown;
  toolCount?: unknown;
  fileCount?: unknown;
  skillCount?: unknown;
};

export type ContextRow = {
  id: string;
  label: string;
  tokens: number;
  count?: string;
};

export type LiveUsage = {
  key: string;
  used: number;
  at: number;
};

export type SessionInfoLike = {
  key: string;
  session: ContextSessionLike | null;
  capacity?: ContextCapacity | null;
  result?: {
    defaults?: ContextDefaults | null;
  } | null;
};

export type CompactionStorage = {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
};

export function isCompactableSessionKey(key: string): boolean {
  return COMPACTABLE_SESSION_KEY.test(key);
}

export function isActiveCompactionPhase(phase: CompactionPhase | null | undefined): boolean {
  return phase === "active" || phase === "retrying";
}

function isTerminalCompactionPhase(phase: CompactionPhase | null | undefined): boolean {
  return phase === "complete" || phase === "skipped" || phase === "failed";
}

export function formatTokens(value: unknown): string {
  if (value == null || value === "") {
    return "";
  }
  const number = Number(value);
  return Number.isFinite(number) ? Math.round(number).toLocaleString() : "";
}

export function estimateTokens(chars: unknown): number {
  return Math.round((Number(chars) || 0) / 4);
}

export function shortTokens(value: unknown): string {
  const number = Math.max(0, Number(value) || 0);
  if (number >= 1_000_000) {
    return `${(number / 1_000_000).toFixed(number % 1_000_000 ? 2 : 0).replace(/\.?0+$/, "")}M`;
  }
  if (number >= 1000) {
    return `${(number / 1000).toFixed(1).replace(/\.0$/, "")}k`;
  }
  return String(Math.round(number));
}

export function sharePercent(value: number, limit: number): string {
  const share = limit > 0 ? (value / limit) * 100 : 0;
  return share > 0 && share < 0.1 ? "<0.1%" : `${share.toFixed(1)}%`;
}

export function contextCapacity(
  session: ContextSessionLike | null | undefined,
  defaults?: ContextDefaults | null,
): ContextCapacity | null {
  if (session?.totalTokens == null) {
    return null;
  }
  const used = Number(session.totalTokens);
  const limit = Number(session.contextTokens || defaults?.contextTokens);
  if (!Number.isFinite(used) || used < 0 || !Number.isFinite(limit) || limit <= 0) {
    return null;
  }
  const percent = Math.min(100, Math.round((used / limit) * 100));
  const sourceBudget = session.pinkieCompactionBudget;
  const compactionBudget =
    sourceBudget &&
    Number(sourceBudget.window) === limit &&
    Number.isFinite(Number(sourceBudget.threshold)) &&
    Number.isFinite(Number(sourceBudget.triggerRatio))
      ? {
          window: Number(sourceBudget.window),
          threshold: Number(sourceBudget.threshold),
          triggerRatio: Number(sourceBudget.triggerRatio),
        }
      : null;
  return {
    used,
    limit,
    percent,
    approximate: session.totalTokensFresh === false,
    compactionBudget,
  };
}

// The prompt size of one model call: input + cache read + cache write, matching
// OpenClaw's own accounting. Falls back to total minus output when those are absent.
export function promptTokensOf(raw: unknown): number {
  if (!raw || typeof raw !== "object") {
    return 0;
  }
  const record = raw as Record<string, unknown>;
  const num = (value: unknown) =>
    Number.isFinite(Number(value)) && Number(value) > 0 ? Number(value) : 0;
  const input = num(
    record.input ??
      record.inputTokens ??
      record.promptTokens ??
      record.prompt_tokens ??
      record.input_tokens,
  );
  const cache =
    num(record.cacheRead ?? record.cache_read_input_tokens) +
    num(record.cacheWrite ?? record.cache_creation_input_tokens);
  if (input + cache > 0) {
    return input + cache;
  }
  const total = num(record.total ?? record.totalTokens ?? record.total_tokens);
  const output = num(
    record.output ?? record.outputTokens ?? record.completionTokens ?? record.completion_tokens,
  );
  return total > output ? total - output : 0;
}

export type LiveUsageResolution = {
  capacity: ContextCapacity | null;
  liveUsage: LiveUsage | null;
};

// While a run is active the session total still describes the previous turn, so
// the live prompt size wins. Once the run ends the stored session total wins.
export function resolveCapacityWithLiveUsage(input: {
  key: string;
  session: ContextSessionLike | null | undefined;
  defaults?: ContextDefaults | null;
  liveUsage: LiveUsage | null;
}): LiveUsageResolution {
  let liveUsage = input.liveUsage;
  if (liveUsage?.key === input.key && input.session?.hasActiveRun !== true) {
    liveUsage = null;
  }
  const capacity = contextCapacity(input.session, input.defaults);
  if (liveUsage?.key !== input.key) {
    return { capacity, liveUsage };
  }
  const limit = Number(
    capacity?.limit || input.session?.contextTokens || input.defaults?.contextTokens,
  );
  const merged =
    contextCapacity(
      {
        ...(input.session || {}),
        totalTokens: liveUsage.used,
        contextTokens: limit,
        totalTokensFresh: true,
      },
      input.defaults,
    ) || capacity;
  return { capacity: merged, liveUsage };
}

export type LiveMessagePayload = {
  sessionKey?: unknown;
  message?: {
    role?: unknown;
    usage?: unknown;
  } | null;
  session?: ContextSessionLike | null;
};

export type LiveMessageResult = {
  handled: boolean;
  liveUsage: LiveUsage | null;
  usageKey: string;
  sessionInfo: SessionInfoLike | null;
  usage: ContextCapacity | null;
  resetFetchedAt: boolean;
};

export function applyLiveMessage(input: {
  payload: LiveMessagePayload | null | undefined;
  currentSessionKey: string;
  liveUsage: LiveUsage | null;
  usageKey: string;
  sessionInfo: SessionInfoLike | null;
  usage: ContextCapacity | null;
  now: number;
}): LiveMessageResult {
  const unchanged: LiveMessageResult = {
    handled: false,
    liveUsage: input.liveUsage,
    usageKey: input.usageKey,
    sessionInfo: input.sessionInfo,
    usage: input.usage,
    resetFetchedAt: false,
  };
  const key = typeof input.payload?.sessionKey === "string" ? input.payload.sessionKey : "";
  const message = input.payload?.message;
  if (!key || key !== input.currentSessionKey || message?.role !== "assistant") {
    return unchanged;
  }
  const used = promptTokensOf(message.usage);
  if (!used) {
    return unchanged;
  }
  let usageKey = input.usageKey;
  let sessionInfo = input.sessionInfo;
  let usage = input.usage;
  const resetFetchedAt = usageKey !== key;
  if (resetFetchedAt) {
    usageKey = key;
    sessionInfo = null;
  }
  const session: ContextSessionLike = {
    ...(sessionInfo?.key === key && sessionInfo.session ? sessionInfo.session : {}),
    ...(input.payload?.session || {}),
    hasActiveRun: true,
  };
  if (!session.contextTokens && usage?.limit) {
    session.contextTokens = usage.limit;
  }
  const resolution = resolveCapacityWithLiveUsage({
    key,
    session,
    defaults: sessionInfo?.result?.defaults,
    liveUsage: { key, used, at: input.now },
  });
  usage = resolution.capacity || usage;
  return {
    handled: true,
    liveUsage: resolution.liveUsage,
    usageKey,
    sessionInfo,
    usage,
    resetFetchedAt,
  };
}

export function contextRows(
  capacity: ContextCapacity,
  breakdown?: ContextBreakdown | null,
): ContextRow[] {
  const reserve = capacity.compactionBudget
    ? Math.max(0, capacity.limit - capacity.compactionBudget.threshold)
    : 0;
  const fixed: ContextRow[] = breakdown
    ? [
        {
          id: "tools",
          label: "工具定义",
          tokens: estimateTokens(breakdown.tools),
          count: breakdown.toolCount ? `${String(breakdown.toolCount)} 个` : "",
        },
        { id: "rules", label: "系统规则", tokens: estimateTokens(breakdown.rules) },
        {
          id: "files",
          label: "人格与记忆文件",
          tokens: estimateTokens(breakdown.files),
          count: breakdown.fileCount ? `${String(breakdown.fileCount)} 个` : "",
        },
        {
          id: "skills",
          label: "技能目录",
          tokens: estimateTokens(breakdown.skills),
          count: breakdown.skillCount ? `${String(breakdown.skillCount)} 个` : "",
        },
      ]
    : [];
  const fixedTotal = fixed.reduce((sum, row) => sum + row.tokens, 0);
  // A stale total can be smaller than the estimate; never show negatives.
  if (fixedTotal > capacity.used && fixedTotal > 0) {
    fixed.forEach((row) => {
      row.tokens = Math.round((row.tokens * capacity.used) / fixedTotal);
    });
  }
  const used: ContextRow[] = breakdown
    ? [
        {
          id: "messages",
          label: "对话消息",
          tokens: Math.max(0, capacity.used - fixed.reduce((sum, row) => sum + row.tokens, 0)),
        },
        ...fixed,
      ]
    : [{ id: "messages", label: "已使用", tokens: capacity.used }];
  const free = Math.max(0, capacity.limit - capacity.used - reserve);
  return [
    ...used,
    ...(reserve
      ? [
          {
            id: "reserve",
            label: "自动整理预留",
            tokens: Math.min(reserve, Math.max(0, capacity.limit - capacity.used)),
          },
        ]
      : []),
    { id: "free", label: "剩余空间", tokens: free },
  ];
}

// Metre uses its own words: context is a score page, compaction is making a clean copy.
export const METRE_ROW: Record<string, string> = {
  messages: "对话",
  tools: "工具",
  rules: "规则",
  files: "人格与记忆",
  skills: "技能目录",
  reserve: "誊清前留白",
  free: "空白",
};

export function metreRows(rows: ContextRow[]): ContextRow[] {
  return rows.map((row) => ({
    ...row,
    label:
      row.id === "messages" && row.label === "已使用" ? "已写" : METRE_ROW[row.id] || row.label,
  }));
}

export function describeThreshold(
  capacity: ContextCapacity | null | undefined,
  metre: boolean,
): string {
  const budget = capacity?.compactionBudget;
  if (!budget) {
    return "";
  }
  return metre
    ? `写到 ${Math.round(budget.triggerRatio * 100)}%（约 ${formatTokens(budget.threshold)} 令牌）会自动誊清`
    : `到约 ${formatTokens(budget.threshold)} 令牌（${Math.round(budget.triggerRatio * 100)}%）时自动整理`;
}

export function contextViewerHeadTitle(metre: boolean): string {
  return metre ? "谱纸" : "上下文";
}

export function contextViewerPercentText(ratio: ContextCapacity | null): string {
  return ratio ? `${ratio.approximate ? "约 " : ""}${ratio.percent}%` : "—";
}

export function contextViewerUsedText(ratio: ContextCapacity | null, metre: boolean): string {
  if (!ratio) {
    return metre ? "还没拿到用量" : "等待会话用量数据";
  }
  return `${metre ? "已写" : "已使用"} ${contextViewerPercentText(ratio)}`;
}

export function contextViewerAmountText(ratio: ContextCapacity | null): string {
  return ratio ? `${shortTokens(ratio.used)} / ${shortTokens(ratio.limit)}` : "";
}

export function contextViewerSourceText(
  ratio: ContextCapacity | null,
  breakdown: ContextBreakdown | null | undefined,
  metre: boolean,
): string {
  if (!ratio) {
    return "";
  }
  if (!breakdown) {
    return "";
  }
  return metre ? "细目是估的" : "明细为估算";
}

export function contextViewerLevel(ratio: ContextCapacity | null): "" | "high" | "mid" | "low" {
  if (!ratio) {
    return "";
  }
  if (ratio.compactionBudget && ratio.used >= ratio.compactionBudget.threshold * 0.9) {
    return "high";
  }
  return ratio.percent >= 50 ? "mid" : "low";
}

export function contextViewerAria(ratio: ContextCapacity | null, thresholdText: string): string {
  if (!ratio) {
    return "上下文容量：等待用量数据";
  }
  const label = contextViewerPercentText(ratio);
  return `上下文容量：已用${label}，${formatTokens(ratio.used)} / ${formatTokens(ratio.limit)} 令牌${thresholdText ? `；${thresholdText}` : ""}`;
}

export function contextViewerNotes(input: {
  ratio: ContextCapacity | null;
  breakdown?: ContextBreakdown | null;
  metre: boolean;
  thresholdText: string;
}): string {
  const { ratio, breakdown, metre, thresholdText } = input;
  const notes: string[] = [];
  if (ratio?.approximate) {
    notes.push(metre ? "用量是估的" : "用量为估算");
  }
  if (thresholdText) {
    notes.push(thresholdText);
  }
  if (metre && ratio) {
    notes.push("誊清：把前面的对话浓缩成一页摘要，接着写");
  }
  if (ratio && !breakdown) {
    notes.push(metre ? "发一条消息后分得出每一类" : "发一条消息后会显示每一类占多少");
  }
  if (!ratio) {
    return metre ? "拿到用量后会自己更新" : "有用量数据后会自动更新";
  }
  return notes.join(metre ? "\n" : " · ");
}

export function contextViewerCompactButton(input: {
  ratio: ContextCapacity | null;
  metre: boolean;
  compacting: boolean;
  streaming: boolean;
}): { text: string; disabled: boolean } {
  const { ratio, metre, compacting, streaming } = input;
  const text = metre
    ? compacting
      ? "正在誊清…"
      : streaming
        ? "这一段奏完再誊清"
        : "现在誊清"
    : compacting
      ? "正在整理上下文…"
      : streaming
        ? "回复结束后可以整理"
        : "现在整理上下文";
  return { text, disabled: compacting || streaming || !ratio };
}

export type CompactionNoticeCopy = {
  message: string;
  description: string;
  elapsed: string;
};

export function compactionNoticeCopy(
  state: CompactionState,
  options: { metre: boolean; now: number },
): CompactionNoticeCopy {
  const { metre, now } = options;
  const active = isActiveCompactionPhase(state.phase);
  let message = "";
  let description = "";
  if (state.phase === "active") {
    message = "正在整理上下文";
    description = "最近内容会保留，历史记录仍可回看。";
  } else if (state.phase === "retrying") {
    message = metre ? "整理好了，接着处理" : "整理好了，接着处理～";
    description = metre
      ? "正在恢复当前任务，工作进度会继续显示。"
      : "碧琪正在恢复当前任务，工作进度会继续显示。";
  } else if (state.phase === "complete") {
    const before = formatTokens(state.beforeTokens);
    const after = formatTokens(state.afterTokens);
    message = "对话整理好啦";
    description =
      before && after
        ? `整理前 ${before} → 整理后 ${after} 令牌`
        : "最近的内容已保留，可以继续当前任务。";
  } else if (state.phase === "skipped") {
    message = "当前内容暂时不需要整理";
  } else {
    message = "这次整理没有完成";
    description = "当前对话仍保留，可以稍后再试。";
  }
  const seconds = Math.max(0, Math.floor((now - Number(state.startedAt)) / 1000));
  const elapsed = active
    ? `已用时 ${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`
    : "";
  return { message, description, elapsed };
}

export function compactionStorageKey(key: string): string {
  return `${COMPACTION_STATE_PREFIX}${encodeURIComponent(key)}`;
}

export function readCompactionState(
  key: string,
  storage: CompactionStorage,
  now: number,
): CompactionState | null {
  if (!key) {
    return null;
  }
  try {
    const state = JSON.parse(
      storage.getItem(compactionStorageKey(key)) || "null",
    ) as CompactionState | null;
    if (!state || !Number.isFinite(Number(state.startedAt))) {
      return null;
    }
    const age = now - Number(state.startedAt);
    if (isTerminalCompactionPhase(state.phase)) {
      if (
        !Number.isFinite(Number(state.completedAt)) ||
        now - Number(state.completedAt) > COMPACTION_COMPLETE_MS
      ) {
        storage.removeItem(compactionStorageKey(key));
        return null;
      }
    } else if (age > COMPACTION_MAX_AGE_MS) {
      storage.removeItem(compactionStorageKey(key));
      return null;
    }
    return state;
  } catch {
    return null;
  }
}

export function saveCompactionState(
  key: string,
  state: CompactionState,
  storage: CompactionStorage,
): void {
  try {
    storage.setItem(compactionStorageKey(key), JSON.stringify(state));
  } catch {
    // Storage may be unavailable or full; the in-memory view still works.
  }
}

export type BeginCompactionInput = {
  source: CompactionSource;
  runId?: string;
  previous?: CompactionState | null;
  now: number;
  usage?: ContextCapacity | null;
  usageKey?: string;
  sessionCompactionCount?: number | null;
};

export function beginCompactionState(
  key: string,
  input: BeginCompactionInput,
): CompactionState | null {
  if (!key) {
    return null;
  }
  const previous = input.previous ?? null;
  const continuing = Boolean(previous && isActiveCompactionPhase(previous.phase));
  const startedAt = continuing && previous ? previous.startedAt : input.now;
  const sessionCount = input.sessionCompactionCount ?? Number.NaN;
  return {
    ...(continuing && previous ? previous : {}),
    phase: "active",
    source: previous?.source || input.source,
    runId: input.runId || previous?.runId || "",
    startedAt,
    beforeTokens: previous?.beforeTokens ?? (input.usageKey === key ? input.usage?.used : null),
    beforeCount: previous?.beforeCount ?? (Number.isFinite(sessionCount) ? sessionCount : null),
  };
}

export function mergeCompactionBaseline(
  state: CompactionState | null,
  startedAt: number,
  info: SessionInfoLike | null,
): CompactionState | null {
  if (!state || state.startedAt !== startedAt || !isActiveCompactionPhase(state.phase)) {
    return state;
  }
  const next = { ...state };
  const used = info?.capacity?.used;
  if (next.beforeTokens == null && typeof used === "number" && Number.isFinite(used)) {
    next.beforeTokens = used;
  }
  const compactionCount = info?.session?.compactionCount;
  if (next.beforeCount == null && Number.isFinite(Number(compactionCount))) {
    next.beforeCount = Number(compactionCount);
  }
  return next;
}

export type CompactionFinishDetails = {
  completed?: boolean;
  outcome?: string;
  final?: boolean;
  tokensBefore?: unknown;
  tokensAfter?: unknown;
  message?: string;
};

export function finishCompactionState(
  previous: CompactionState | null,
  details: CompactionFinishDetails,
  now: number,
): CompactionState | null {
  if (!previous || (isTerminalCompactionPhase(previous.phase) && details.final !== true)) {
    return null;
  }
  const phase: CompactionPhase = details.completed
    ? "complete"
    : details.outcome === "skipped"
      ? "skipped"
      : "failed";
  const beforeTokens =
    details.tokensBefore != null && Number.isFinite(Number(details.tokensBefore))
      ? Number(details.tokensBefore)
      : previous.beforeTokens;
  const afterTokens =
    details.tokensAfter != null && Number.isFinite(Number(details.tokensAfter))
      ? Number(details.tokensAfter)
      : null;
  return {
    ...previous,
    phase,
    completedAt: now,
    beforeTokens,
    afterTokens,
    message: details.message || "",
  };
}

export function mergeCompactionAfterTokens(
  state: CompactionState | null,
  completedAt: number,
  info: SessionInfoLike | null,
): CompactionState | null {
  if (!state || state.phase !== "complete" || state.completedAt !== completedAt) {
    return null;
  }
  const next = { ...state };
  const totalTokens = info?.session?.totalTokens;
  if (Number.isFinite(Number(totalTokens))) {
    next.afterTokens = Number(totalTokens);
  }
  return next;
}

export function reconcileCompactionState(
  state: CompactionState | null,
  session: ContextSessionLike | null | undefined,
  capacity: ContextCapacity | null | undefined,
): CompactionFinishDetails | null {
  if (!state || !isActiveCompactionPhase(state.phase)) {
    return null;
  }
  const beforeCount = state.beforeCount;
  const sessionCount = session?.compactionCount;
  const countAdvanced =
    beforeCount != null &&
    Number.isFinite(Number(beforeCount)) &&
    Number.isFinite(Number(sessionCount)) &&
    Number(sessionCount) > Number(beforeCount);
  const beforeTokens = state.beforeTokens;
  const used = capacity?.used;
  const tokenCountDropped =
    beforeTokens != null &&
    Number.isFinite(Number(beforeTokens)) &&
    Number.isFinite(Number(used)) &&
    Number(used) < Number(beforeTokens);
  if (countAdvanced || tokenCountDropped) {
    return { completed: true, tokensBefore: state.beforeTokens, tokensAfter: capacity?.used };
  }
  return null;
}

export type CompactionEventPayload = {
  sessionKey?: unknown;
  stream?: unknown;
  state?: unknown;
  runId?: unknown;
  operation?: unknown;
  phase?: unknown;
  operationId?: unknown;
  completed?: unknown;
  tokensBefore?: unknown;
  tokensAfter?: unknown;
  data?: Record<string, unknown> | null;
  [key: string]: unknown;
};

export function isTerminalCompactionEvent(
  name: string,
  payload: CompactionEventPayload | null | undefined,
): boolean {
  const lifecyclePhase = payload?.data?.phase;
  return (
    (name === "agent" &&
      payload?.stream === "lifecycle" &&
      ["end", "error"].includes(String(lifecyclePhase))) ||
    (name === "chat" && ["final", "aborted", "error"].includes(String(payload?.state)))
  );
}

export type CompactionEventResult =
  | { kind: "none"; refreshUsage: boolean }
  | { kind: "begin"; refreshUsage: false; source: CompactionSource; runId: string }
  | { kind: "finish"; refreshUsage: boolean; details: CompactionFinishDetails }
  | { kind: "retrying"; refreshUsage: false; runId: string }
  | { kind: "drop"; refreshUsage: false };

// Mirrors the gateway event handling for compaction. `session.message` is
// handled separately by applyLiveMessage, so it maps to a no-op here.
export function reduceCompactionEvent(
  name: string,
  payload: CompactionEventPayload | null | undefined,
  state: CompactionState | null,
): CompactionEventResult {
  const key = typeof payload?.sessionKey === "string" ? payload.sessionKey : "";
  if (!key || !isCompactableSessionKey(key)) {
    return { kind: "none", refreshUsage: false };
  }
  if (name === "session.message") {
    return { kind: "none", refreshUsage: false };
  }
  if (isTerminalCompactionEvent(name, payload)) {
    // The compaction already succeeded before retrying the original task. Its
    // matching terminal event clears the continuation notice, including errors.
    // Never finish another run's notice.
    if (state?.phase === "retrying" && state.runId && state.runId === payload?.runId) {
      return { kind: "finish", refreshUsage: true, details: { completed: true } };
    }
    return { kind: "none", refreshUsage: true };
  }
  if (name === "session.operation" && payload?.operation === "compact") {
    if (payload.phase === "start") {
      return {
        kind: "begin",
        refreshUsage: false,
        source: "manual",
        runId: typeof payload.operationId === "string" ? payload.operationId : "",
      };
    }
    if (payload.phase === "end") {
      return {
        kind: "finish",
        refreshUsage: true,
        details: {
          completed: payload.completed === true,
          outcome: payload.completed === false ? "failed" : "",
          tokensBefore: payload.tokensBefore,
          tokensAfter: payload.tokensAfter,
        },
      };
    }
    return { kind: "none", refreshUsage: false };
  }
  if (name !== "agent" || payload?.stream !== "compaction") {
    return { kind: "none", refreshUsage: false };
  }
  const details = payload.data || {};
  if (details.phase === "start") {
    return {
      kind: "begin",
      refreshUsage: false,
      source: "automatic",
      runId: typeof payload.runId === "string" ? payload.runId : "",
    };
  }
  if (details.phase === "end" && details.willRetry === true && details.completed === true) {
    // The gateway only flips an existing notice to "retrying"; with no state
    // there is nothing to continue.
    if (!state) {
      return { kind: "none", refreshUsage: false };
    }
    return {
      kind: "retrying",
      refreshUsage: false,
      runId: typeof payload.runId === "string" && payload.runId ? payload.runId : state.runId || "",
    };
  }
  if (details.phase === "end" && details.preflight === true && details.skipped === true) {
    // The pre-send check decided nothing needed compacting: drop the notice quietly.
    if (state && isActiveCompactionPhase(state.phase)) {
      return { kind: "drop", refreshUsage: false };
    }
    return { kind: "none", refreshUsage: false };
  }
  if (details.phase === "end") {
    return {
      kind: "finish",
      refreshUsage: true,
      details: {
        completed: details.completed === true,
        outcome: details.completed === false ? "failed" : "",
        tokensBefore: details.tokensBefore,
        tokensAfter: details.tokensAfter,
      },
    };
  }
  return { kind: "none", refreshUsage: false };
}

export const COMPACTION_ACTIVE_PHASES = ACTIVE_COMPACTION_PHASES;
export const COMPACTION_TERMINAL_PHASES = TERMINAL_COMPACTION_PHASES;
