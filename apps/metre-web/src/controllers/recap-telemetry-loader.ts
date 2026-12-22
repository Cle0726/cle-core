/**
 * Throttled loader for the slow `sessions.usage` gateway RPC, feeding both
 * the month-recap bar (`metre-recap-bar-logic.ts`) and the runtime telemetry
 * capsules (`components/telemetry/{usage,context,latency}.ts`) from a single
 * fetch, plus a lazily-loaded per-session usage breakdown for inline row
 * expansion in the all-sessions board.
 *
 * Zero DOM, zero globals -- callers own rendering; this module only owns
 * the fetch/throttle/cache state machine and the RPC-payload parsing. It
 * never fabricates a number: every exact count in the returned snapshot was
 * read from the RPC payload, and a value this module cannot derive stays
 * `null` rather than defaulting to a misleading zero.
 */

import type { RecapBarModel } from "../components/shell/metre-recap-bar-logic.js";
import { monthLabel } from "../components/shell/metre-recap-bar-logic.js";
import type { ContextCapacity } from "../components/telemetry/context.js";
import { contextCapacityOf } from "../components/telemetry/context.js";
import type { LatencySample, LatencySummary } from "../components/telemetry/latency.js";
import { summarizeLatency } from "../components/telemetry/latency.js";
import type { UsageTotals, UsageTurn } from "../components/telemetry/usage.js";
import { accumulateUsage, formatCostUsd, formatTokenCount } from "../components/telemetry/usage.js";

/** Minimal gateway RPC surface this loader depends on. */
export interface RecapTelemetryRpc {
  request(method: string, params?: Record<string, unknown>): Promise<unknown>;
}

export interface RecapTelemetryLoaderOptions {
  readonly rpc: RecapTelemetryRpc;
  /** Minimum time between same-scope live `sessions.usage` calls; default 15s. */
  readonly minIntervalMs?: number;
  /** Clock hook for tests; defaults to `Date.now`. */
  readonly now?: () => number;
}

export interface RefreshParams {
  readonly sessions: readonly string[];
  readonly month: string;
  /** Bypasses the throttle window (still deduplicates a call already in flight). */
  readonly force?: boolean;
}

/** Per-session usage breakdown, with exact counts only -- never estimated. */
export interface SessionUsageSummary {
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly totalTokens: number;
  readonly costUsd: number | null;
  readonly turnCount: number;
}

/** Loading/error tracking for one lazily-loaded session row. */
export interface SessionUsageState {
  readonly summary: SessionUsageSummary | null;
  readonly loading: boolean;
  readonly error: string | null;
}

export interface RecapTelemetrySnapshot {
  readonly recap: RecapBarModel | null;
  readonly telemetry: {
    readonly context: ContextCapacity | null;
    readonly latency: LatencySummary | null;
    readonly usage: UsageTotals | null;
  };
  readonly perSessionUsage: ReadonlyMap<string, SessionUsageSummary>;
  readonly loading: boolean;
  readonly error: string | null;
  readonly lastFetchedAt: number | null;
  /** Loading/error state for sessions fetched one at a time via {@link RecapTelemetryLoader.loadSessionUsage}. */
  readonly sessionUsageState: ReadonlyMap<string, SessionUsageState>;
}

export interface RecapTelemetryLoader {
  getSnapshot(): RecapTelemetrySnapshot;
  subscribe(listener: (snapshot: RecapTelemetrySnapshot) => void): () => void;
  refresh(params: RefreshParams): Promise<RecapTelemetrySnapshot>;
  loadSessionUsage(sessionKey: string, options?: { force?: boolean }): Promise<SessionUsageSummary | null>;
  dispose(): void;
}

export const DEFAULT_MIN_INTERVAL_MS = 15_000;

const USAGE_LOAD_ERROR = "读取用量失败，请稍后重试";

function toFiniteOrZero(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

function toFiniteOrNull(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" ? (value as Record<string, unknown>) : {};
}

/** Raw per-session numeric readout, kept unrounded so totals built from it stay exact. */
interface ParsedSessionUsage {
  readonly input: number;
  readonly output: number;
  readonly cacheRead: number;
  readonly cacheWrite: number;
  readonly costUsd: number | null;
  readonly turnCount: number;
}

function parseSessionUsage(raw: unknown): ParsedSessionUsage {
  const r = asRecord(raw);
  const turns = Array.isArray(r.turns) ? r.turns : null;
  const turnCount = typeof r.turnCount === "number" && Number.isFinite(r.turnCount) ? r.turnCount : turns ? turns.length : 0;
  return {
    input: toFiniteOrZero(r.input ?? r.inputTokens),
    output: toFiniteOrZero(r.output ?? r.outputTokens),
    cacheRead: toFiniteOrZero(r.cacheRead ?? r.cacheReadTokens),
    cacheWrite: toFiniteOrZero(r.cacheWrite ?? r.cacheWriteTokens),
    costUsd: toFiniteOrNull(r.costUsd ?? r.cost),
    turnCount,
  };
}

function toUsageTurn(p: ParsedSessionUsage): UsageTurn {
  return { input: p.input, output: p.output, cacheRead: p.cacheRead, cacheWrite: p.cacheWrite, costUsd: p.costUsd };
}

function toSessionUsageSummary(p: ParsedSessionUsage): SessionUsageSummary {
  return {
    inputTokens: p.input,
    outputTokens: p.output,
    totalTokens: p.input + p.output + p.cacheRead + p.cacheWrite,
    costUsd: p.costUsd,
    turnCount: p.turnCount,
  };
}

/** Accepts either an array of session entries or a sessionKey-keyed map. */
function extractSessionEntries(sessionsLike: unknown): Array<[string, unknown]> {
  if (Array.isArray(sessionsLike)) {
    return sessionsLike.map((entry, index) => {
      const r = asRecord(entry);
      const key = typeof r.key === "string" ? r.key : typeof r.sessionKey === "string" ? r.sessionKey : String(index);
      return [key, entry];
    });
  }
  if (sessionsLike && typeof sessionsLike === "object") {
    return Object.entries(sessionsLike as Record<string, unknown>);
  }
  return [];
}

function parseTotals(rawTotals: unknown, parsedSessions: readonly ParsedSessionUsage[]): UsageTotals {
  if (rawTotals && typeof rawTotals === "object") {
    return accumulateUsage([toUsageTurn(parseSessionUsage(rawTotals))]);
  }
  return accumulateUsage(parsedSessions.map(toUsageTurn));
}

function parseContext(raw: unknown): ContextCapacity | null {
  if (!raw || typeof raw !== "object") {
    return null;
  }
  const r = raw as Record<string, unknown>;
  const budgetRaw = asRecord(r.compactionBudget);
  const window = toFiniteOrNull(budgetRaw.window);
  const threshold = toFiniteOrNull(budgetRaw.threshold);
  const triggerRatio = toFiniteOrNull(budgetRaw.triggerRatio);
  const compactionBudget = window != null && threshold != null && triggerRatio != null ? { window, threshold, triggerRatio } : null;
  return contextCapacityOf(toFiniteOrNull(r.used), toFiniteOrNull(r.limit), {
    approximate: typeof r.approximate === "boolean" ? r.approximate : undefined,
    compactionBudget,
  });
}

function parseLatency(raw: unknown): LatencySummary | null {
  if (!raw || typeof raw !== "object") {
    return null;
  }
  const r = raw as Record<string, unknown>;
  if (Array.isArray(r.samples)) {
    const samples: LatencySample[] = r.samples.map((s) => {
      const sr = asRecord(s);
      return { firstTokenMs: toFiniteOrNull(sr.firstTokenMs), totalMs: toFiniteOrZero(sr.totalMs) };
    });
    return summarizeLatency(samples);
  }
  if (typeof r.sampleCount === "number") {
    return {
      sampleCount: toFiniteOrZero(r.sampleCount),
      avgFirstTokenMs: toFiniteOrNull(r.avgFirstTokenMs),
      avgTotalMs: toFiniteOrNull(r.avgTotalMs),
      p95TotalMs: toFiniteOrNull(r.p95TotalMs),
    };
  }
  return null;
}

interface ParsedUsagePayload {
  readonly sessionSummaries: ReadonlyMap<string, ParsedSessionUsage>;
  readonly totals: UsageTotals;
  readonly context: ContextCapacity | null;
  readonly latency: LatencySummary | null;
  readonly sessionCount: number;
}

/** Parses either the `{ totals, sessions, context?, latency? }` payload shape or a bare array/map of session entries. */
function parseUsagePayload(payload: unknown): ParsedUsagePayload {
  const root = asRecord(payload);
  const sessionsLike = "sessions" in root ? root.sessions : payload;
  const entries = extractSessionEntries(sessionsLike);
  const sessionSummaries = new Map<string, ParsedSessionUsage>();
  for (const [key, raw] of entries) {
    sessionSummaries.set(key, parseSessionUsage(raw));
  }
  const totals = parseTotals(root.totals, Array.from(sessionSummaries.values()));
  return {
    sessionSummaries,
    totals,
    context: parseContext(root.context),
    latency: parseLatency(root.latency),
    sessionCount: entries.length,
  };
}

function buildRecap(month: string, sessionCount: number, totals: UsageTotals): RecapBarModel {
  const totalTokens = totals.input + totals.output + totals.cacheRead + totals.cacheWrite;
  const lines = [`${monthLabel(month)}共 ${sessionCount} 个会话，消耗 ${formatTokenCount(totalTokens)} tokens`];
  if (totals.costUsd != null) {
    lines.push(`预估花费 ${formatCostUsd(totals.costUsd)}`);
  }
  return { month, lines, short: lines.length <= 1 };
}

function emptySnapshot(): RecapTelemetrySnapshot {
  return {
    recap: null,
    telemetry: { context: null, latency: null, usage: null },
    perSessionUsage: new Map(),
    loading: false,
    error: null,
    lastFetchedAt: null,
    sessionUsageState: new Map(),
  };
}

// Install the shared promise before the loading notification can re-enter the
// loader. Dispatch still starts synchronously, including for forced reloads.
function startShared<T>(register: (pending: Promise<T>) => void, start: () => Promise<T>): Promise<T> {
  let resolve!: (value: Promise<T>) => void;
  const pending = new Promise<T>((done) => { resolve = done; });
  register(pending);
  resolve(start());
  return pending;
}

export function createRecapTelemetryLoader(options: RecapTelemetryLoaderOptions): RecapTelemetryLoader {
  const { rpc } = options;
  const minIntervalMs = options.minIntervalMs ?? DEFAULT_MIN_INTERVAL_MS;
  const now = options.now ?? (() => Date.now());

  let snapshot = emptySnapshot();
  const listeners = new Set<(s: RecapTelemetrySnapshot) => void>();
  let disposed = false;
  interface Scope {
    key: string;
    inFlight: Promise<RecapTelemetrySnapshot> | null;
  }
  let current: Scope | null = null;
  const sessionInFlight = new Map<string, Promise<SessionUsageSummary | null>>();
  const activeLoads = new Map<string, symbol>();

  function setSnapshot(next: RecapTelemetrySnapshot): void {
    snapshot = next;
    for (const listener of listeners) {
      listener(snapshot);
    }
  }

  async function doRefresh(params: RefreshParams, scope: Scope): Promise<RecapTelemetrySnapshot> {
    setSnapshot({ ...snapshot, loading: true, error: null });
    if (scope !== current) {
      return snapshot;
    }
    try {
      const payload = await rpc.request("sessions.usage", { sessions: params.sessions, month: params.month });
      if (scope !== current) {
        return snapshot;
      }
      const parsed = parseUsagePayload(payload);
      const perSessionUsage = new Map<string, SessionUsageSummary>();
      const sessionUsageState = new Map<string, SessionUsageState>();
      for (const [key, parsedUsage] of parsed.sessionSummaries) {
        const summary = toSessionUsageSummary(parsedUsage);
        perSessionUsage.set(key, summary);
        sessionUsageState.set(key, { summary, loading: false, error: null });
      }
      const next: RecapTelemetrySnapshot = {
        recap: buildRecap(params.month, parsed.sessionCount, parsed.totals),
        telemetry: { context: parsed.context, latency: parsed.latency, usage: parsed.totals },
        perSessionUsage,
        loading: false,
        error: null,
        lastFetchedAt: now(),
        sessionUsageState,
      };
      setSnapshot(next);
      return next;
    } catch {
      if (scope !== current) {
        return snapshot;
      }
      const next: RecapTelemetrySnapshot = { ...snapshot, loading: false, error: USAGE_LOAD_ERROR };
      setSnapshot(next);
      return next;
    }
  }

  function refresh(params: RefreshParams): Promise<RecapTelemetrySnapshot> {
    if (disposed) {
      return Promise.resolve(snapshot);
    }
    // Session order can change on every message without changing the totals.
    const key = JSON.stringify([params.month, params.sessions.toSorted()]);
    if (current?.key !== key) {
      current = { key, inFlight: null };
      snapshot = emptySnapshot();
      activeLoads.clear();
      sessionInFlight.clear();
    }
    const scope = current;
    if (scope.inFlight) {
      return scope.inFlight;
    }
    if (!params.force && snapshot.lastFetchedAt != null && now() - snapshot.lastFetchedAt < minIntervalMs) {
      return Promise.resolve(snapshot);
    }
    return startShared<RecapTelemetrySnapshot>(
      (pending) => { scope.inFlight = pending; },
      () => doRefresh(params, scope).finally(() => {
        scope.inFlight = null;
      }),
    );
  }

  async function doLoadSessionUsage(sessionKey: string): Promise<SessionUsageSummary | null> {
    const token = Symbol();
    activeLoads.set(sessionKey, token);
    const previous = snapshot.sessionUsageState.get(sessionKey) ?? null;
    const loadingState = new Map(snapshot.sessionUsageState);
    loadingState.set(sessionKey, { summary: previous?.summary ?? null, loading: true, error: null });
    setSnapshot({ ...snapshot, sessionUsageState: loadingState });
    if (activeLoads.get(sessionKey) !== token) {
      return null;
    }
    try {
      const payload = await rpc.request("sessions.usage", { key: sessionKey });
      if (activeLoads.get(sessionKey) !== token) {
        return null;
      }
      const summary = toSessionUsageSummary(parseSessionUsage(payload));
      const nextState = new Map(snapshot.sessionUsageState);
      nextState.set(sessionKey, { summary, loading: false, error: null });
      const nextPerSession = new Map(snapshot.perSessionUsage);
      nextPerSession.set(sessionKey, summary);
      setSnapshot({ ...snapshot, sessionUsageState: nextState, perSessionUsage: nextPerSession });
      return summary;
    } catch {
      if (activeLoads.get(sessionKey) !== token) {
        return null;
      }
      const stale = snapshot.sessionUsageState.get(sessionKey) ?? null;
      const nextState = new Map(snapshot.sessionUsageState);
      nextState.set(sessionKey, { summary: stale?.summary ?? null, loading: false, error: USAGE_LOAD_ERROR });
      setSnapshot({ ...snapshot, sessionUsageState: nextState });
      return null;
    } finally {
      if (activeLoads.get(sessionKey) === token) {
        activeLoads.delete(sessionKey);
      }
    }
  }

  function loadSessionUsage(sessionKey: string, opts?: { force?: boolean }): Promise<SessionUsageSummary | null> {
    if (disposed) {
      return Promise.resolve(null);
    }
    const existingCall = sessionInFlight.get(sessionKey);
    if (existingCall && !opts?.force) {
      return existingCall;
    }
    if (!opts?.force) {
      const cached = snapshot.sessionUsageState.get(sessionKey);
      if (cached?.summary != null) {
        return Promise.resolve(cached.summary);
      }
    }
    const promise: Promise<SessionUsageSummary | null> = startShared<SessionUsageSummary | null>(
      (pending) => sessionInFlight.set(sessionKey, pending),
      () => doLoadSessionUsage(sessionKey).finally(() => {
        if (sessionInFlight.get(sessionKey) === promise) {
          sessionInFlight.delete(sessionKey);
        }
      }),
    );
    return promise;
  }

  return {
    getSnapshot: () => snapshot,
    subscribe: (listener) => {
      if (!disposed) {
        listeners.add(listener);
      }
      return () => listeners.delete(listener);
    },
    refresh,
    loadSessionUsage,
    dispose: () => {
      disposed = true;
      current = null;
      activeLoads.clear();
      sessionInFlight.clear();
      snapshot = emptySnapshot();
      listeners.clear();
    },
  };
}
