// K8-3/K8-4: strongly typed client for the read-only `metre.board.*` gateway
// RPCs (`metre.board.snapshot`, `metre.board.pendingCount`,
// `metre.board.externalVoices`), mirroring the backend projection
// (`src/gateway/metre-board-projection.ts`) and the handler contract
// (`src/gateway/server-methods/metre-board.ts`) without importing either --
// this module declares and defensively parses its own copy of the wire
// shapes, the same way `rpc-types.ts`/`thread-rpc-client.ts` duplicate
// backend contracts at the transport boundary rather than reaching across
// it. Zero DOM, zero `window`/global state, zero `ui/src` dependency, zero
// `any`, zero third-party/upstream brand words.
//
// All three RPCs are read-only: every method is attempted regardless of
// connection state (the transport itself may still reject it), so this
// client takes only an `rpc` port -- no `getConnectionState` gate, unlike
// the write-capable siblings (`bridge-client.ts`, `thread-rpc-client.ts`).
//
// Every failure is reclassified into exactly four `MetreBoardRpcError`
// kinds with a clear Chinese-language reason:
// - "not_supported": the gateway does not know this method (unknown method).
// - "locked": Metre is locked and the request was blocked at the gate
// (`src/gateway/pinkie-metre-lock.ts`); the gate's own Chinese message is
// preserved verbatim.
// - "disconnected": the gateway transport is not connected.
// - "invalid_payload": anything else, including a response that fails
// runtime shape validation (missing/illegal fields never crash -- they
// throw this clearly-worded error instead).
//
// Same-method-and-params requests in flight are deduplicated onto a single
// shared Promise; the cache entry is always cleared once that Promise
// settles (success or failure), so a failed request never wedges later
// retries onto a dead Promise.

export type MetreBoardVoiceMark = "done" | "run" | "fail" | "wait";

export interface MetreBoardUsageSummary {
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
  readonly mark: MetreBoardVoiceMark;
  readonly status: string | null;
  readonly doing: boolean;
  readonly startedAt: number | null;
  readonly endedAt: number | null;
  readonly requestAt: number | null;
  /** Latest event time for this voice; drives the "N 没有动静" hint. */
  readonly lastActiveAt: number | null;
  /** Tool being run right now (only while `mark === "run"`). */
  readonly doingText: string | null;
  /** One-line failure reason (only while `mark === "fail"`). */
  readonly failReason: string | null;
  readonly usage: MetreBoardUsageSummary;
}

export interface MetreBoardPlanStepView {
  readonly id: string;
  readonly text: string;
  readonly state: "done" | "active" | "stuck" | "pending";
}

export interface MetreBoardPendingView {
  readonly id: string;
  readonly threadId: string;
  readonly source: "user_question" | "approval";
  readonly summary: string;
  readonly createdAt: number | null;
}

export interface MetreBoardFileChangeView {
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

export interface MetreBoardVoiceErrorView {
  readonly threadId: string;
  readonly reason: string;
  readonly at: number;
  readonly kind: string;
}

export interface MetreBoardInfraErrorView {
  readonly threadId: string;
  readonly reason: string;
  readonly at: number;
  readonly kind: string;
}

export interface MetreBoardCounts {
  readonly total: number;
  readonly running: number;
  readonly done: number;
  readonly failed: number;
  readonly waiting: number;
  readonly returned: number;
}

/** State word for "此刻"; pause / stopped / offline are layered on by the front end. */
export type MetreBoardPhase = "before" | "run" | "wait" | "rest";

export interface MetreBoardSnapshot {
  readonly generatedAt: number;
  readonly voices: readonly MetreBoardVoiceView[];
  readonly plan: readonly MetreBoardPlanStepView[];
  readonly pending: readonly MetreBoardPendingView[];
  readonly changes: readonly MetreBoardFileChangeView[];
  readonly measures: readonly MetreBoardMeasureView[];
  /** Voice (business) errors only. */
  readonly errors: readonly MetreBoardVoiceErrorView[];
  /** Gateway / storage / network errors, kept apart from voice errors. */
  readonly infraErrors: readonly MetreBoardInfraErrorView[];
  /** Time of the first dispatch event, or null before any. */
  readonly startedAt: number | null;
  readonly counts: MetreBoardCounts;
  readonly phase: MetreBoardPhase;
  readonly usage: MetreBoardUsageSummary;
  readonly rawCount: number;
  readonly lastSequence: number;
}

export interface MetreBoardScope {
  readonly threadIds?: readonly string[];
  readonly parentThreadId?: string;
}

export interface MetreBoardSnapshotOptions {
  readonly now?: number;
}

export interface MetreBoardRpc {
  request(method: string, params?: Readonly<Record<string, unknown>>): Promise<unknown>;
}

export interface MetreBoardClientPorts {
  readonly rpc: MetreBoardRpc;
}

export type MetreBoardRpcErrorKind =
  | "not_supported"
  | "locked"
  | "disconnected"
  | "invalid_payload";

/** Carries a clear Chinese-language reason and one of the four canonical error kinds. */
export class MetreBoardRpcError extends Error {
  readonly kind: MetreBoardRpcErrorKind;
  constructor(kind: MetreBoardRpcErrorKind, message: string) {
    super(message);
    this.name = "MetreBoardRpcError";
    this.kind = kind;
  }
}

// Substring of the release-build Metre lock gate's refusal message
// (`PINKIE_METRE_LOCK_MESSAGE` in `src/gateway/pinkie-metre-lock.ts`), used
// only to classify an already-Chinese gateway error -- never imported
// across the frontend/backend boundary.
const LOCK_MESSAGE_MARKER = "开发者密码解锁";

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function asFiniteNumberOr(value: unknown, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

function asNullableFiniteNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function asStringOr(value: unknown, fallback: string): string {
  return typeof value === "string" ? value : fallback;
}

function asNullableString(value: unknown): string | null {
  return typeof value === "string" ? value : null;
}

function isVoiceMark(value: unknown): value is MetreBoardVoiceMark {
  return value === "done" || value === "run" || value === "fail" || value === "wait";
}

function parseUsageSummary(raw: unknown): MetreBoardUsageSummary {
  const record = isPlainRecord(raw) ? raw : {};
  return {
    inputTokens: asFiniteNumberOr(record.inputTokens, 0),
    outputTokens: asFiniteNumberOr(record.outputTokens, 0),
    totalTokens: asFiniteNumberOr(record.totalTokens, 0),
    points: asFiniteNumberOr(record.points, 0),
  };
}

/** Drops an entry whose `threadId`/`mark` cannot be trusted rather than crashing the whole list. */
function parseVoiceView(raw: unknown): MetreBoardVoiceView | null {
  if (!isPlainRecord(raw) || typeof raw.threadId !== "string" || !raw.threadId) {
    return null;
  }
  if (!isVoiceMark(raw.mark)) {
    return null;
  }
  return {
    threadId: raw.threadId,
    parentThreadId: asNullableString(raw.parentThreadId),
    title: asStringOr(raw.title, ""),
    model: asNullableString(raw.model),
    external: raw.external === true,
    provider: asNullableString(raw.provider),
    mark: raw.mark,
    status: asNullableString(raw.status),
    doing: raw.doing === true,
    startedAt: asNullableFiniteNumber(raw.startedAt),
    endedAt: asNullableFiniteNumber(raw.endedAt),
    requestAt: asNullableFiniteNumber(raw.requestAt),
    lastActiveAt: asNullableFiniteNumber(raw.lastActiveAt),
    doingText: asNullableString(raw.doingText),
    failReason: asNullableString(raw.failReason),
    usage: parseUsageSummary(raw.usage),
  };
}

function parsePlanStepView(raw: unknown): MetreBoardPlanStepView | null {
  if (!isPlainRecord(raw) || typeof raw.id !== "string" || !raw.id) {
    return null;
  }
  const state = raw.state;
  if (state !== "done" && state !== "active" && state !== "stuck" && state !== "pending") {
    return null;
  }
  return { id: raw.id, text: asStringOr(raw.text, ""), state };
}

function parsePendingView(raw: unknown): MetreBoardPendingView | null {
  if (
    !isPlainRecord(raw) ||
    typeof raw.id !== "string" ||
    !raw.id ||
    typeof raw.threadId !== "string" ||
    !raw.threadId
  ) {
    return null;
  }
  const source = raw.source;
  if (source !== "user_question" && source !== "approval") {
    return null;
  }
  return {
    id: raw.id,
    threadId: raw.threadId,
    source,
    summary: asStringOr(raw.summary, ""),
    createdAt: asNullableFiniteNumber(raw.createdAt),
  };
}

function parseFileChangeView(raw: unknown): MetreBoardFileChangeView | null {
  if (
    !isPlainRecord(raw) ||
    typeof raw.threadId !== "string" ||
    !raw.threadId ||
    typeof raw.path !== "string" ||
    !raw.path
  ) {
    return null;
  }
  return {
    threadId: raw.threadId,
    path: raw.path,
    added: asFiniteNumberOr(raw.added, 0),
    removed: asFiniteNumberOr(raw.removed, 0),
    at: asNullableFiniteNumber(raw.at),
  };
}

function parseMeasureView(raw: unknown): MetreBoardMeasureView | null {
  if (
    !isPlainRecord(raw) ||
    typeof raw.id !== "string" ||
    !raw.id ||
    typeof raw.threadId !== "string" ||
    !raw.threadId
  ) {
    return null;
  }
  const sequence = raw.sequence;
  const at = raw.at;
  if (typeof sequence !== "number" || !Number.isFinite(sequence)) {
    return null;
  }
  if (typeof at !== "number" || !Number.isFinite(at)) {
    return null;
  }
  return {
    id: raw.id,
    sequence,
    threadId: raw.threadId,
    kind: asStringOr(raw.kind, ""),
    label: asStringOr(raw.label, ""),
    at,
  };
}

function parseVoiceErrorView(raw: unknown): MetreBoardVoiceErrorView | null {
  if (!isPlainRecord(raw) || typeof raw.threadId !== "string" || !raw.threadId) {
    return null;
  }
  const at = raw.at;
  if (typeof at !== "number" || !Number.isFinite(at)) {
    return null;
  }
  return {
    threadId: raw.threadId,
    reason: asStringOr(raw.reason, ""),
    at,
    kind: asStringOr(raw.kind, ""),
  };
}

function isCount(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

function parseCounts(raw: unknown): MetreBoardCounts {
  const record = isPlainRecord(raw) ? raw : {};
  return {
    total: isCount(record.total) ? record.total : 0,
    running: isCount(record.running) ? record.running : 0,
    done: isCount(record.done) ? record.done : 0,
    failed: isCount(record.failed) ? record.failed : 0,
    waiting: isCount(record.waiting) ? record.waiting : 0,
    returned: isCount(record.returned) ? record.returned : 0,
  };
}

function parsePhase(raw: unknown): MetreBoardPhase {
  return raw === "run" || raw === "wait" || raw === "rest" ? raw : "before";
}

function parseList<T>(raw: unknown, parseItem: (item: unknown) => T | null): readonly T[] {
  if (!Array.isArray(raw)) {
    return [];
  }
  const result: T[] = [];
  for (const item of raw) {
    const parsed = parseItem(item);
    if (parsed !== null) {
      result.push(parsed);
    }
  }
  return result;
}

/** Parses a `metre.board.snapshot` response; returns `null` for any shape it cannot trust. */
export function parseMetreBoardSnapshot(raw: unknown): MetreBoardSnapshot | null {
  if (!isPlainRecord(raw)) {
    return null;
  }
  const { generatedAt, rawCount, lastSequence } = raw;
  if (typeof generatedAt !== "number" || !Number.isFinite(generatedAt)) {
    return null;
  }
  if (!isCount(rawCount)) {
    return null;
  }
  if (!isCount(lastSequence)) {
    return null;
  }
  return {
    generatedAt,
    voices: parseList(raw.voices, parseVoiceView),
    plan: parseList(raw.plan, parsePlanStepView),
    pending: parseList(raw.pending, parsePendingView),
    changes: parseList(raw.changes, parseFileChangeView),
    measures: parseList(raw.measures, parseMeasureView),
    errors: parseList(raw.errors, parseVoiceErrorView),
    infraErrors: parseList(raw.infraErrors, parseVoiceErrorView),
    startedAt: asNullableFiniteNumber(raw.startedAt),
    counts: parseCounts(raw.counts),
    phase: parsePhase(raw.phase),
    usage: parseUsageSummary(raw.usage),
    rawCount,
    lastSequence,
  };
}

/** Parses a `metre.board.pendingCount` response; returns `null` for any shape it cannot trust. */
export function parsePendingCountResult(raw: unknown): number | null {
  if (!isPlainRecord(raw)) {
    return null;
  }
  const count = raw.count;
  return isCount(count) ? count : null;
}

/** Parses a `metre.board.externalVoices` response; returns `null` for any shape it cannot trust. */
export function parseExternalVoicesResult(raw: unknown): readonly MetreBoardVoiceView[] | null {
  if (!isPlainRecord(raw) || !Array.isArray(raw.voices)) {
    return null;
  }
  return parseList(raw.voices, parseVoiceView);
}

/**
 * Reclassifies any thrown value into one of the four canonical
 * `MetreBoardRpcError` kinds with a clear Chinese-language reason. A
 * `MetreBoardRpcError` thrown earlier in the same call (e.g. a parse
 * failure) passes through unchanged.
 */
function classifyMetreBoardError(error: unknown, method: string): MetreBoardRpcError {
  if (error instanceof MetreBoardRpcError) {
    return error;
  }
  const message = error instanceof Error ? error.message : String(error);
  if (/gateway not connected|gateway disconnected|request timeout/i.test(message)) {
    return new MetreBoardRpcError("disconnected", "网关未连接，暂不可读取总谱数据。");
  }
  if (/unknown method/i.test(message)) {
    return new MetreBoardRpcError("not_supported", `网关不支持 ${method}（unknown method）。`);
  }
  if (message.includes(LOCK_MESSAGE_MARKER)) {
    return new MetreBoardRpcError("locked", message);
  }
  return new MetreBoardRpcError("invalid_payload", message || `${method} 请求失败`);
}

function scopeParams(scope?: MetreBoardScope): Record<string, unknown> {
  if (!scope) {
    return {};
  }
  const params: Record<string, unknown> = {};
  if (scope.threadIds !== undefined) {
    params.threadIds = [...scope.threadIds];
  }
  if (scope.parentThreadId !== undefined) {
    params.parentThreadId = scope.parentThreadId;
  }
  return params;
}

/** Deterministic stringification (sorted object keys) so param order never splits the dedupe cache. */
function stableStringify(value: unknown): string {
  if (Array.isArray(value)) {
    return `[${value.map((item) => stableStringify(item)).join(",")}]`;
  }
  if (isPlainRecord(value)) {
    const keys = Object.keys(value).toSorted();
    return `{${keys
      .map((key) => `${JSON.stringify(key)}:${stableStringify(value[key])}`)
      .join(",")}}`;
  }
  return JSON.stringify(value);
}

function dedupeKey(method: string, params: Readonly<Record<string, unknown>>): string {
  return `${method}:${stableStringify(params)}`;
}

/**
 * Strongly typed client for the read-only `metre.board.*` RPCs. Every method
 * is attempted regardless of connection state; the transport itself may
 * still reject it, and any failure (including a response that fails
 * runtime shape validation) surfaces as a {@link MetreBoardRpcError} with
 * one of the four canonical kinds.
 *
 * In-flight requests for the same method and parameters are deduplicated
 * onto a single shared Promise; once that Promise settles (success or
 * failure) its cache entry is removed, so a failed request never wedges a
 * later retry onto a dead Promise.
 */
export class MetreBoardClient {
  private readonly inFlight = new Map<string, Promise<unknown>>();

  constructor(private readonly ports: MetreBoardClientPorts) {}

  /** Forget requests owned by a previous gateway connection. */
  invalidate(): void {
    this.inFlight.clear();
  }

  private dedupe<T>(
    method: string,
    params: Readonly<Record<string, unknown>>,
    run: () => Promise<T>,
  ): Promise<T> {
    const key = dedupeKey(method, params);
    const existing = this.inFlight.get(key);
    if (existing) {
      return existing as Promise<T>;
    }
    const promise = run().finally(() => {
      // An older connection may finish after a replacement request took this key.
      if (this.inFlight.get(key) === promise) {
        this.inFlight.delete(key);
      }
    });
    this.inFlight.set(key, promise);
    return promise;
  }

  async getSnapshot(
    scope?: MetreBoardScope,
    options?: MetreBoardSnapshotOptions,
  ): Promise<MetreBoardSnapshot> {
    const params: Record<string, unknown> = {
      ...scopeParams(scope),
      ...(options?.now !== undefined ? { now: options.now } : {}),
    };
    return this.dedupe("metre.board.snapshot", params, async () => {
      try {
        const raw = await this.ports.rpc.request("metre.board.snapshot", params);
        const snapshot = parseMetreBoardSnapshot(raw);
        if (!snapshot) {
          throw new MetreBoardRpcError(
            "invalid_payload",
            "metre.board.snapshot 返回了无法解析的总谱快照",
          );
        }
        return snapshot;
      } catch (error) {
        throw classifyMetreBoardError(error, "metre.board.snapshot");
      }
    });
  }

  async getPendingCount(scope?: MetreBoardScope): Promise<number> {
    const params = scopeParams(scope);
    return this.dedupe("metre.board.pendingCount", params, async () => {
      try {
        const raw = await this.ports.rpc.request("metre.board.pendingCount", params);
        const count = parsePendingCountResult(raw);
        if (count === null) {
          throw new MetreBoardRpcError(
            "invalid_payload",
            "metre.board.pendingCount 返回了无法解析的计数",
          );
        }
        return count;
      } catch (error) {
        throw classifyMetreBoardError(error, "metre.board.pendingCount");
      }
    });
  }

  async getExternalVoices(scope?: MetreBoardScope): Promise<readonly MetreBoardVoiceView[]> {
    const params = scopeParams(scope);
    return this.dedupe("metre.board.externalVoices", params, async () => {
      try {
        const raw = await this.ports.rpc.request("metre.board.externalVoices", params);
        const voices = parseExternalVoicesResult(raw);
        if (voices === null) {
          throw new MetreBoardRpcError(
            "invalid_payload",
            "metre.board.externalVoices 返回了无法解析的声部列表",
          );
        }
        return voices;
      } catch (error) {
        throw classifyMetreBoardError(error, "metre.board.externalVoices");
      }
    });
  }
}

// --- Pure state-reduction helpers for the future workstation board panel ---
//
// No DOM, no globals, no subscriptions: the panel drives these itself from
// its own snapshot-fetch results and connection-state observations.

export type MetreBoardViewStatus = "loading" | "ready" | "stale" | "error";

export interface MetreBoardViewState {
  readonly status: MetreBoardViewStatus;
  readonly snapshot: MetreBoardSnapshot | null;
  readonly error: MetreBoardRpcError | null;
}

export const INITIAL_METRE_BOARD_VIEW_STATE: MetreBoardViewState = {
  status: "loading",
  snapshot: null,
  error: null,
};

/** A fetch has started: keeps the last snapshot on screen (if any) while it resolves. */
export function metreBoardViewLoading(state: MetreBoardViewState): MetreBoardViewState {
  return { status: "loading", snapshot: state.snapshot, error: null };
}

/** A fetch resolved: the new snapshot replaces whatever was shown before, clearing any error/staleness. */
export function metreBoardViewReady(
  _state: MetreBoardViewState,
  snapshot: MetreBoardSnapshot,
): MetreBoardViewState {
  return { status: "ready", snapshot, error: null };
}

/** The gateway transport dropped: keeps the last snapshot (if any) but marks it stale, clearing any error. */
export function metreBoardViewDisconnected(state: MetreBoardViewState): MetreBoardViewState {
  return { status: "stale", snapshot: state.snapshot, error: null };
}

/** A fetch failed: keeps the last snapshot (if any) on screen alongside the error, for the panel to render. */
export function metreBoardViewError(
  state: MetreBoardViewState,
  error: MetreBoardRpcError,
): MetreBoardViewState {
  return { status: "error", snapshot: state.snapshot, error };
}
