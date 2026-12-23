// K8-4: pure, dependency-injected UI client for the read-only metre-board RPCs.
//
// All gateway access goes through the injected transport port. No DOM, no globals,
// no timers, no third-party imports: the module only validates payloads, classifies
// failures into fixed Chinese copy, coalesces identical concurrent requests, and
// keeps a small view state. No sample data is ever fabricated.

export const METRE_BOARD_METHODS = Object.freeze({
  snapshot: "metre.board.snapshot",
  pendingCount: "metre.board.pendingCount",
  externalVoices: "metre.board.externalVoices",
});

/** Data that has not arrived yet is shown as loading — never as a sample board. */
export const METRE_BOARD_LOADING_COPY_ZH = "正在读取";

const DEFAULT_TIMEOUT_MS = 10_000;

const UNSUPPORTED_RE = /unknown method|method not found|not implemented|unsupported/i;
const LOCKED_RE = /开发者密码|解锁|metre.*lock/i;

const UNSUPPORTED_MESSAGE_ZH = "当前内核版本暂不支持总谱只读接口";
const LOCKED_MESSAGE_ZH = "正式版中 Metre 需要先输入开发者密码解锁";
const INVALID_PAYLOAD_MESSAGE_ZH = "总谱返回数据格式异常，请稍后重试";
const ERROR_MESSAGE_ZH = "暂时无法读取总谱数据，请稍后重试";

const STALE_MESSAGE_ZH = "连接已断开，显示断线前的数据";

export interface MetreBoardRpcTransport {
  request(
    method: string,
    params: Readonly<Record<string, unknown>>,
    timeoutMs: number,
  ): Promise<unknown>;
}

export interface MetreBoardScope {
  readonly threadIds?: readonly string[];
  readonly parentThreadId?: string;
  readonly now?: number;
}

export interface MetreBoardRpcClientOptions {
  readonly rpc: MetreBoardRpcTransport;
  readonly timeoutMs?: number;
  readonly now?: () => number;
}

export type MetreBoardFailureReason = "unsupported" | "locked" | "invalid_payload" | "error";

export type MetreBoardResult<T> =
  | { readonly ok: true; readonly data: T; readonly fetchedAt: number }
  | { readonly ok: false; readonly reason: MetreBoardFailureReason; readonly messageZh: string };

export type MetreBoardViewStatus =
  | "loading"
  | "ready"
  | "stale"
  | "locked"
  | "unsupported"
  | "error";

export interface MetreBoardStateView {
  readonly status: MetreBoardViewStatus;
  readonly labelZh: string;
  readonly snapshot: MetreBoardSnapshotView | null;
  readonly lastUpdatedAt: number | null;
  readonly messageZh: string | null;
}

// Strongly typed mirrors of the gateway projection payloads (src/gateway/metre-board-projection.ts).

export type MetreBoardMarkView = "wait" | "fail" | "run" | "done";
export type MetreBoardPendingSourceView = "approval" | "user_question" | "unknown";
export type MetreBoardPlanStateView = "pending" | "in_progress" | "completed";

export interface MetreBoardUsageView {
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly totalTokens: number;
  readonly points: number;
}

export interface MetreBoardVoiceView {
  readonly threadId: string;
  readonly parentThreadId: string | null;
  readonly title: string;
  readonly model: string | null;
  readonly external: boolean;
  readonly provider: string | null;
  readonly mark: MetreBoardMarkView;
  readonly status: string | null;
  readonly doing: boolean;
  readonly startedAt: number | null;
  readonly endedAt: number | null;
  readonly requestAt: number | null;
  readonly usage: MetreBoardUsageView;
}

export interface MetreBoardPendingView {
  readonly id: string;
  readonly threadId: string;
  readonly source: MetreBoardPendingSourceView;
  readonly summary: string;
  readonly createdAt: number | null;
}

export interface MetreBoardPlanStepView {
  readonly id: string;
  readonly text: string;
  readonly state: MetreBoardPlanStateView;
}

export interface MetreBoardChangeView {
  readonly threadId: string;
  readonly path: string;
  readonly added: number;
  readonly removed: number;
  readonly at: number | null;
}

export interface MetreBoardMeasureView {
  readonly id: string;
  readonly sequence: number;
  readonly threadId: string;
  readonly kind: string;
  readonly label: string;
  readonly at: number;
}

export interface MetreBoardErrorView {
  readonly threadId: string;
  readonly reason: string;
  readonly at: number;
  readonly kind: string;
}

export interface MetreBoardSnapshotView {
  readonly generatedAt: number;
  readonly voices: readonly MetreBoardVoiceView[];
  readonly plan: readonly MetreBoardPlanStepView[];
  readonly pending: readonly MetreBoardPendingView[];
  readonly changes: readonly MetreBoardChangeView[];
  readonly measures: readonly MetreBoardMeasureView[];
  readonly errors: readonly MetreBoardErrorView[];
  readonly usage: MetreBoardUsageView;
  readonly rawCount: number;
  readonly lastSequence: number;
}

export interface MetreBoardRpcClient {
  fetchSnapshot(scope?: MetreBoardScope): Promise<MetreBoardResult<MetreBoardSnapshotView>>;
  fetchPendingCount(scope?: MetreBoardScope): Promise<MetreBoardResult<number>>;
  fetchExternalVoices(
    scope?: MetreBoardScope,
  ): Promise<MetreBoardResult<readonly MetreBoardVoiceView[]>>;
  getViewState(): MetreBoardStateView;
  markDisconnected(): void;
  /** Discard the prior session snapshot and any pending response ownership. */
  clearSnapshot(): void;
}

type UnknownRecord = Record<string, unknown>;

const MARKS: readonly MetreBoardMarkView[] = ["wait", "fail", "run", "done"];
const PENDING_SOURCES: readonly MetreBoardPendingSourceView[] = [
  "approval",
  "user_question",
  "unknown",
];
const PLAN_STATES: readonly MetreBoardPlanStateView[] = ["pending", "in_progress", "completed"];

function isRecord(value: unknown): value is UnknownRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function finiteNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function optionalNumber(value: unknown): number | null | undefined {
  if (value === undefined || value === null) {
    return value === undefined ? undefined : null;
  }
  return finiteNumber(value);
}

function nonEmptyString(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 ? value : null;
}

function optionalString(value: unknown): string | null | undefined {
  if (value === undefined || value === null) {
    return value === undefined ? undefined : null;
  }
  return nonEmptyString(value) === null ? null : (value as string);
}

function fromList<T>(value: unknown, parse: (item: unknown) => T | null): readonly T[] | null {
  if (!Array.isArray(value)) {
    return null;
  }
  const parsed: T[] = [];
  for (const item of value) {
    const result = parse(item);
    if (result === null) {
      return null;
    }
    parsed.push(result);
  }
  return parsed;
}

function parseUsage(raw: unknown): MetreBoardUsageView | null {
  if (!isRecord(raw)) {
    return null;
  }
  const inputTokens = finiteNumber(raw.inputTokens);
  const outputTokens = finiteNumber(raw.outputTokens);
  const totalTokens = finiteNumber(raw.totalTokens);
  const points = finiteNumber(raw.points);
  if (inputTokens === null || outputTokens === null || totalTokens === null || points === null) {
    return null;
  }
  return { inputTokens, outputTokens, totalTokens, points };
}

function parseVoice(raw: unknown): MetreBoardVoiceView | null {
  if (!isRecord(raw)) {
    return null;
  }
  const threadId = nonEmptyString(raw.threadId);
  const title = nonEmptyString(raw.title);
  const mark = MARKS.find((candidate) => candidate === raw.mark);
  const parentThreadId = optionalString(raw.parentThreadId);
  const model = optionalString(raw.model);
  const provider = optionalString(raw.provider);
  const status = optionalString(raw.status);
  const startedAt = optionalNumber(raw.startedAt);
  const endedAt = optionalNumber(raw.endedAt);
  const requestAt = optionalNumber(raw.requestAt);
  const usage = parseUsage(raw.usage);
  if (
    threadId === null ||
    title === null ||
    mark === undefined ||
    parentThreadId === undefined ||
    model === undefined ||
    provider === undefined ||
    status === undefined ||
    startedAt === undefined ||
    endedAt === undefined ||
    requestAt === undefined ||
    usage === null ||
    typeof raw.external !== "boolean" ||
    typeof raw.doing !== "boolean"
  ) {
    return null;
  }
  return {
    threadId,
    parentThreadId,
    title,
    model,
    external: raw.external,
    provider,
    mark,
    status,
    doing: raw.doing,
    startedAt,
    endedAt,
    requestAt,
    usage,
  };
}

function parsePending(raw: unknown): MetreBoardPendingView | null {
  if (!isRecord(raw)) {
    return null;
  }
  const id = nonEmptyString(raw.id);
  const threadId = nonEmptyString(raw.threadId);
  const source = PENDING_SOURCES.find((candidate) => candidate === raw.source);
  const summary = nonEmptyString(raw.summary);
  const createdAt = optionalNumber(raw.createdAt);
  if (
    id === null ||
    threadId === null ||
    source === undefined ||
    summary === null ||
    createdAt === undefined
  ) {
    return null;
  }
  return { id, threadId, source, summary, createdAt };
}

function parsePlanStep(raw: unknown): MetreBoardPlanStepView | null {
  if (!isRecord(raw)) {
    return null;
  }
  const id = nonEmptyString(raw.id);
  const text = nonEmptyString(raw.text);
  const state = PLAN_STATES.find((candidate) => candidate === raw.state);
  if (id === null || text === null || state === undefined) {
    return null;
  }
  return { id, text, state };
}

function parseChange(raw: unknown): MetreBoardChangeView | null {
  if (!isRecord(raw)) {
    return null;
  }
  const threadId = nonEmptyString(raw.threadId);
  const path = nonEmptyString(raw.path);
  const added = finiteNumber(raw.added);
  const removed = finiteNumber(raw.removed);
  const at = optionalNumber(raw.at);
  if (
    threadId === null ||
    path === null ||
    added === null ||
    removed === null ||
    at === undefined
  ) {
    return null;
  }
  return { threadId, path, added, removed, at };
}

function parseMeasure(raw: unknown): MetreBoardMeasureView | null {
  if (!isRecord(raw)) {
    return null;
  }
  const id = nonEmptyString(raw.id);
  const sequence = finiteNumber(raw.sequence);
  const threadId = nonEmptyString(raw.threadId);
  const kind = nonEmptyString(raw.kind);
  const label = nonEmptyString(raw.label);
  const at = finiteNumber(raw.at);
  if (
    id === null ||
    sequence === null ||
    threadId === null ||
    kind === null ||
    label === null ||
    at === null
  ) {
    return null;
  }
  return { id, sequence, threadId, kind, label, at };
}

function parseError(raw: unknown): MetreBoardErrorView | null {
  if (!isRecord(raw)) {
    return null;
  }
  const threadId = nonEmptyString(raw.threadId);
  const reason = nonEmptyString(raw.reason);
  const kind = nonEmptyString(raw.kind);
  const at = finiteNumber(raw.at);
  if (threadId === null || reason === null || kind === null || at === null) {
    return null;
  }
  return { threadId, reason, at, kind };
}

/** Validates a snapshot payload field by field; malformed data yields null, never a guess. */
export function parseMetreBoardSnapshot(raw: unknown): MetreBoardSnapshotView | null {
  if (!isRecord(raw)) {
    return null;
  }
  const generatedAt = finiteNumber(raw.generatedAt);
  const rawCount = finiteNumber(raw.rawCount);
  const lastSequence = finiteNumber(raw.lastSequence);
  const usage = parseUsage(raw.usage);
  const voices = fromList(raw.voices, parseVoice);
  const plan = fromList(raw.plan, parsePlanStep);
  const pending = fromList(raw.pending, parsePending);
  const changes = fromList(raw.changes, parseChange);
  const measures = fromList(raw.measures, parseMeasure);
  const errors = fromList(raw.errors, parseError);
  if (
    generatedAt === null ||
    rawCount === null ||
    lastSequence === null ||
    usage === null ||
    voices === null ||
    plan === null ||
    pending === null ||
    changes === null ||
    measures === null ||
    errors === null
  ) {
    return null;
  }
  return {
    generatedAt,
    voices,
    plan,
    pending,
    changes,
    measures,
    errors,
    usage,
    rawCount,
    lastSequence,
  };
}

/** Validates `{ count }`; only a finite number is accepted. */
export function parseMetreBoardPendingCount(raw: unknown): number | null {
  if (!isRecord(raw)) {
    return null;
  }
  return finiteNumber(raw.count);
}

/** Validates `{ voices }`; each voice must pass the full voice validator. */
export function parseMetreBoardExternalVoices(raw: unknown): readonly MetreBoardVoiceView[] | null {
  if (!isRecord(raw)) {
    return null;
  }
  return fromList(raw.voices, parseVoice);
}

function toFailure(error: unknown): Extract<MetreBoardResult<never>, { ok: false }> {
  const rawMessage = error instanceof Error ? error.message : String(error);
  if (UNSUPPORTED_RE.test(rawMessage)) {
    return { ok: false, reason: "unsupported", messageZh: UNSUPPORTED_MESSAGE_ZH };
  }
  if (LOCKED_RE.test(rawMessage)) {
    return { ok: false, reason: "locked", messageZh: LOCKED_MESSAGE_ZH };
  }
  return { ok: false, reason: "error", messageZh: ERROR_MESSAGE_ZH };
}

function invalidPayload(): Extract<MetreBoardResult<never>, { ok: false }> {
  return { ok: false, reason: "invalid_payload", messageZh: INVALID_PAYLOAD_MESSAGE_ZH };
}

function normalizeScope(scope: MetreBoardScope | undefined): Readonly<Record<string, unknown>> {
  if (!scope) {
    return {};
  }
  const threadIds = Array.isArray(scope.threadIds)
    ? scope.threadIds.filter(
        (value): value is string => typeof value === "string" && value.trim().length > 0,
      )
    : [];
  const params: UnknownRecord = {};
  if (threadIds.length > 0) {
    params.threadIds = threadIds.map((value) => value.trim());
  }
  const trimmedParentThreadId =
    typeof scope.parentThreadId === "string" ? scope.parentThreadId.trim() : "";
  if (trimmedParentThreadId.length > 0) {
    params.parentThreadId = trimmedParentThreadId;
  }
  const now = finiteNumber(scope.now);
  if (now !== null) {
    params.now = now;
  }
  return params;
}

function scopeKey(scope: MetreBoardScope | undefined): string {
  const params = normalizeScope(scope);
  return JSON.stringify(params);
}

const INITIAL_VIEW_STATE: MetreBoardStateView = Object.freeze({
  status: "loading",
  labelZh: METRE_BOARD_LOADING_COPY_ZH,
  snapshot: null,
  lastUpdatedAt: null,
  messageZh: null,
});

/**
 * Creates the board RPC client. Every capability is a pure function of the
 * injected transport plus the local in-flight/state records; nothing global
 * is read or written.
 */
export function createMetreBoardRpcClient(
  options: MetreBoardRpcClientOptions,
): MetreBoardRpcClient {
  const timeoutMs = finiteNumber(options.timeoutMs) ?? DEFAULT_TIMEOUT_MS;
  const readNow = options.now ?? (() => Date.now());
  let inFlight = new Map<string, Promise<unknown>>();
  let viewState: MetreBoardStateView = INITIAL_VIEW_STATE;

  function currentTime(): number {
    const value = finiteNumber(readNow());
    return value ?? 0;
  }

  function setFailedState(failure: Extract<MetreBoardResult<never>, { ok: false }>): void {
    if (failure.reason === "locked" || failure.reason === "unsupported") {
      viewState = {
        status: failure.reason,
        labelZh: failure.messageZh,
        snapshot: null,
        lastUpdatedAt: null,
        messageZh: failure.messageZh,
      };
      return;
    }
    viewState = {
      status: "error",
      labelZh: failure.messageZh,
      snapshot: viewState.snapshot,
      lastUpdatedAt: viewState.lastUpdatedAt,
      messageZh: failure.messageZh,
    };
  }

  async function request<T>(
    method: string,
    scope: MetreBoardScope | undefined,
    parse: (raw: unknown) => T | null,
    onSuccess: (data: T, fetchedAt: number) => void,
  ): Promise<MetreBoardResult<T>> {
    const key = `${method}\n${scopeKey(scope)}`;
    const requests = inFlight;
    const ownsView = () => requests === inFlight && method === METRE_BOARD_METHODS.snapshot;
    const existing = requests.get(key);
    if (existing) {
      try {
        const raw = await existing;
        const data = parse(raw);
        if (data === null) {
          return invalidPayload();
        }
        return { ok: true, data, fetchedAt: currentTime() };
      } catch (error) {
        return toFailure(error);
      }
    }

    const pending = options.rpc.request(method, normalizeScope(scope), timeoutMs);
    requests.set(key, pending);
    try {
      const raw = await pending;
      const data = parse(raw);
      if (data === null) {
        const failure = invalidPayload();
        if (ownsView()) {
          setFailedState(failure);
        }
        return failure;
      }
      const fetchedAt = currentTime();
      if (requests === inFlight) {
        onSuccess(data, fetchedAt);
      }
      return { ok: true, data, fetchedAt };
    } catch (error) {
      const failure = toFailure(error);
      if (ownsView()) {
        setFailedState(failure);
      }
      return failure;
    } finally {
      requests.delete(key);
    }
  }

  return {
    fetchSnapshot(scope) {
      return request(
        METRE_BOARD_METHODS.snapshot,
        scope,
        parseMetreBoardSnapshot,
        (data, fetchedAt) => {
          viewState = {
            status: "ready",
            labelZh: METRE_BOARD_LOADING_COPY_ZH,
            snapshot: data,
            lastUpdatedAt: fetchedAt,
            messageZh: null,
          };
        },
      );
    },

    fetchPendingCount(scope) {
      return request(METRE_BOARD_METHODS.pendingCount, scope, parseMetreBoardPendingCount, () => {
        // The count is a badge-only RPC; it does not change the board view state.
      });
    },

    fetchExternalVoices(scope) {
      return request(
        METRE_BOARD_METHODS.externalVoices,
        scope,
        parseMetreBoardExternalVoices,
        () => {
          // External voices are supplementary; the snapshot drives the view state.
        },
      );
    },

    getViewState() {
      return viewState;
    },

    clearSnapshot() {
      inFlight = new Map();
      viewState = INITIAL_VIEW_STATE;
    },

    markDisconnected() {
      // Old requests may still settle, but cannot update or evict work on the new connection.
      inFlight = new Map();
      if (viewState.snapshot !== null) {
        viewState = {
          status: "stale",
          labelZh: STALE_MESSAGE_ZH,
          snapshot: viewState.snapshot,
          lastUpdatedAt: viewState.lastUpdatedAt,
          messageZh: STALE_MESSAGE_ZH,
        };
      }
    },
  };
}
