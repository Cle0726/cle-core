// Side-by-side answer-compare live controller (Mac K8-3 Gap Lane W10): wires
// the pure `../state/compare-state.ts` model to two concurrent `chat.send`
// RPCs and their streaming `chat` events, and locks the composer against
// normal sends and attachments while a comparison is active (W10 "禁附件、
// 比较态锁普通发送"). Zero DOM; the Lit host
// (`components/compare/metre-compare.ts`) renders `getSnapshot().model` and
// calls back into this controller for every user action (stop a side, keep
// a side, discard both).
//
// Scope note: this file and its sibling test are the full extent of this
// slice. It is intentionally not wired into `metre-app.ts` or `main.ts` --
// same boundary `metre-compare.ts` already drew for its own PR.

import {
  bothSidesTerminal,
  canResolve,
  getSide,
  isSideTerminal,
  resolveDiscardBoth,
  resolveKeepSide,
  type CompareModel,
  type CompareResolution,
  type CompareSideId,
  type CompareSideState,
} from "../state/compare-state.js";

/** Minimal structural RPC port this controller needs for `chat.send`/`chat.abort` -- satisfied
 * by the real gateway client or any test double, matching `LiveShellRpc`/`LiveShellRpcPort`'s
 * own shape elsewhere in this directory. */
export interface CompareLiveRpcPort {
  request(method: string, params?: Readonly<Record<string, unknown>>): Promise<unknown>;
}

/** One side's request: which model answers it, and an optional display label (defaults to "A"/"B"). */
export interface CompareSideRequest {
  readonly model: string;
  readonly label?: string;
}

export interface StartCompareOptions {
  readonly sessionKey: string;
  readonly prompt: string;
  readonly sideA: CompareSideRequest;
  readonly sideB: CompareSideRequest;
  /** W10 "禁附件": a non-empty list always rejects `startCompare`, regardless of content. */
  readonly attachments?: readonly unknown[];
}

/** Incoming gateway `chat` stream event, as routed to this controller by whatever thread/event
 * plumbing the host uses. Matched to a side by `runId` (once known) or `idempotencyKey` (from
 * the moment `startCompare` dispatched it, before the `chat.send` response names a `runId`). */
export interface CompareChatEventPayload {
  readonly runId?: string;
  readonly idempotencyKey?: string;
  readonly sessionKey?: string;
  readonly state: "delta" | "final" | "aborted" | "error";
  /** Incremental text to append (delta framing). Ignored when `text` is also present. */
  readonly delta?: string;
  /** Cumulative snapshot text that replaces the side's text outright (snapshot framing) --
   * mirrors the `"snapshot" | "delta"` distinction `transport/thread-stream-client.ts` already
   * makes for replay, so either framing round-trips without duplicating characters. */
  readonly text?: string;
  readonly errorMessage?: string;
}

export interface CompareResolvedDetail {
  readonly resolution: CompareResolution;
  readonly keptSide: CompareSideId | null;
  readonly sessionKey: string;
}

export interface CompareLiveControllerOptions {
  readonly rpc: CompareLiveRpcPort;
  /** Invoked once a resolution is made ("keep" or "discard-both"), after the model records it. */
  readonly onResolved?: (detail: CompareResolvedDetail) => void;
  /** Mints the per-session id embedded in both sides' idempotency keys (`compare-<id>-a/-b`).
   * Injectable so a test can assert on deterministic keys without depending on `crypto.randomUUID`. */
  readonly createId?: () => string;
}

export interface CompareLiveSnapshot {
  readonly active: boolean;
  readonly normalSendLocked: boolean;
  readonly attachmentsAllowed: boolean;
  readonly sessionKey: string | null;
  readonly model: CompareModel | null;
  readonly runIds: Readonly<Record<CompareSideId, string | null>>;
}

interface CompareSession {
  readonly stopping: Set<CompareSideId>;
  readonly sessionKey: string;
  model: CompareModel;
  runIds: { a: string | null; b: string | null };
  readonly idempotencyKeys: { a: string; b: string };
}

function defaultCreateId(): string {
  const cryptoLike = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto;
  if (cryptoLike?.randomUUID) {
    return cryptoLike.randomUUID();
  }
  return `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

function sanitizeErrorMessage(error: unknown): string {
  if (error instanceof Error && error.message.length > 0) {
    return error.message;
  }
  if (typeof error === "string" && error.length > 0) {
    return error;
  }
  return "发送失败";
}

function extractRunId(result: unknown): string | null {
  if (typeof result !== "object" || result === null) {
    return null;
  }
  const runId = (result as Record<string, unknown>).runId;
  return typeof runId === "string" && runId.length > 0 ? runId : null;
}

/** Picks which of the (possibly several) candidate sides a stream event should land on. A
 * `runId`/`idempotencyKey` match is normally unique, but a test double (or a backend quirk)
 * can hand both sides the same literal id -- when that happens, route the event to whichever
 * candidate is still non-terminal rather than always pinning it to the first candidate, so a
 * second event for the other side isn't silently swallowed by an already-terminal "a". Returns
 * `null` when there are no candidates, or when every candidate is already terminal. */
function pickNonTerminalSide(model: CompareModel, candidates: readonly CompareSideId[]): CompareSideId | null {
  for (const candidate of candidates) {
    if (!isSideTerminal(getSide(model, candidate))) {
      return candidate;
    }
  }
  return candidates[0] ?? null;
}

/**
 * Side-by-side compare controller: owns a `CompareModel` plus the two
 * concurrent `chat.send` runs that feed it, and the composer-lock reads that
 * the composer's W10 wiring checks every render.
 */
export class CompareLiveController {
  private readonly rpc: CompareLiveRpcPort;
  private readonly onResolved?: (detail: CompareResolvedDetail) => void;
  private readonly createId: () => string;
  private readonly listeners = new Set<(snapshot: CompareLiveSnapshot) => void>();
  private session: CompareSession | null = null;
  private disposed = false;

  constructor(options: CompareLiveControllerOptions) {
    this.rpc = options.rpc;
    this.onResolved = options.onResolved;
    this.createId = options.createId ?? defaultCreateId;
  }

  /** True once a compare session exists and has not yet been resolved. */
  isActive(): boolean {
    return this.session !== null && this.session.model.resolution === null;
  }

  /** W10 "比较态锁普通发送": normal send stays locked for exactly as long as `isActive()`. */
  isNormalSendLocked(): boolean {
    return this.isActive();
  }

  /** W10 "禁附件": the composer's attachment tray stays disabled for exactly as long as `isActive()`. */
  areAttachmentsAllowed(): boolean {
    return !this.isActive();
  }

  getSnapshot(): CompareLiveSnapshot {
    if (this.session === null) {
      return {
        active: false,
        normalSendLocked: false,
        attachmentsAllowed: true,
        sessionKey: null,
        model: null,
        runIds: { a: null, b: null },
      };
    }
    return {
      active: this.isActive(),
      normalSendLocked: this.isNormalSendLocked(),
      attachmentsAllowed: this.areAttachmentsAllowed(),
      sessionKey: this.session.sessionKey,
      model: this.session.model,
      runIds: { ...this.session.runIds },
    };
  }

  subscribe(listener: (snapshot: CompareLiveSnapshot) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  dispose(): void {
    this.disposed = true;
    this.session = null;
    this.listeners.clear();
  }

  private notify(): void {
    if (this.disposed) {
      return;
    }
    const snapshot = this.getSnapshot();
    for (const listener of this.listeners) {
      listener(snapshot);
    }
  }

  /** Starts a dual-branch comparison: validates the request, seeds a fresh `CompareModel` with
   * both sides `"streaming"`, and dispatches two concurrent `chat.send` calls. Throws (never
   * starts anything) on any W10 guard violation; callers surface the Chinese message as-is. */
  startCompare(options: StartCompareOptions): void {
    if (this.disposed) {
      throw new Error("并排比较控制器已销毁");
    }
    const { sessionKey, prompt, sideA, sideB, attachments } = options;
    if (attachments !== undefined && attachments.length > 0) {
      throw new Error("并排答模式下不支持携带附件");
    }
    if (this.isActive()) {
      throw new Error("已有一组并排比较正在进行中，请先完成当前比较");
    }
    if (!sideA.model || !sideB.model) {
      throw new Error("请为两侧都选择模型");
    }
    if (sideA.model === sideB.model) {
      throw new Error("两侧模型不能相同");
    }
    if (prompt.trim().length === 0) {
      throw new Error("请输入要比较的提示词");
    }

    const id = this.createId();
    const idempotencyKeys = { a: `compare-${id}-a`, b: `compare-${id}-b` };
    const model: CompareModel = {
      sides: [
        { id: "a", label: sideA.label ?? "A", status: "streaming", text: "" },
        { id: "b", label: sideB.label ?? "B", status: "streaming", text: "" },
      ],
      resolution: null,
    };
    this.session = { sessionKey, model, stopping: new Set(), runIds: { a: null, b: null }, idempotencyKeys };

    this.dispatchSide("a", sessionKey, prompt, sideA.model, idempotencyKeys.a);
    this.dispatchSide("b", sessionKey, prompt, sideB.model, idempotencyKeys.b);
    this.notify();
  }

  private dispatchSide(
    sideId: CompareSideId,
    sessionKey: string,
    prompt: string,
    model: string,
    idempotencyKey: string,
  ): void {
    void this.rpc
      .request("chat.send", { sessionKey, message: prompt, model, idempotencyKey })
      .then((result) => {
        const session = this.session;
        if (this.disposed || session === null || session.idempotencyKeys[sideId] !== idempotencyKey) {
          return;
        }
        session.runIds = { ...session.runIds, [sideId]: extractRunId(result) ?? idempotencyKey };
        this.notify();
      })
      .catch((error: unknown) => {
        const session = this.session;
        if (this.disposed || session === null || session.idempotencyKeys[sideId] !== idempotencyKey) {
          return;
        }
        // A terminal stream event may arrive before the send acknowledgement.
        if (isSideTerminal(getSide(session.model, sideId))) {
          return;
        }
        // Only this side fails -- the other side's own dispatch/stream is untouched, matching
        // W10's "一侧失败不拖睷另一侧" requirement.
        this.updateSide(sideId, (side) => ({
          ...side,
          status: "error",
          errorMessage: sanitizeErrorMessage(error),
        }));
      });
  }

  private updateSide(sideId: CompareSideId, updater: (side: CompareSideState) => CompareSideState): void {
    const session = this.session;
    if (session === null) {
      return;
    }
    const [first, second] = session.model.sides;
    const nextFirst = first.id === sideId ? updater(first) : first;
    const nextSecond = second.id === sideId ? updater(second) : second;
    session.model = { ...session.model, sides: [nextFirst, nextSecond] };
    this.notify();
  }

  private resolveSideId(payload: CompareChatEventPayload): CompareSideId | null {
    const session = this.session;
    if (session === null) {
      return null;
    }
    if (payload.sessionKey !== undefined && payload.sessionKey !== session.sessionKey) {
      return null;
    }
    if (payload.runId !== undefined) {
      const candidates: CompareSideId[] = [];
      if (payload.runId === (session.runIds.a ?? session.idempotencyKeys.a)) {
        candidates.push("a");
      }
      if (payload.runId === (session.runIds.b ?? session.idempotencyKeys.b)) {
        candidates.push("b");
      }
      const matched = pickNonTerminalSide(session.model, candidates);
      if (matched !== null) {
        return matched;
      }
    }
    if (payload.idempotencyKey !== undefined) {
      const candidates: CompareSideId[] = [];
      if (payload.idempotencyKey === session.idempotencyKeys.a) {
        candidates.push("a");
      }
      if (payload.idempotencyKey === session.idempotencyKeys.b) {
        candidates.push("b");
      }
      const matched = pickNonTerminalSide(session.model, candidates);
      if (matched !== null) {
        return matched;
      }
    }
    return null;
  }

  /** Ingests one streamed `chat` event, routing it to whichever side's `runId`/`idempotencyKey`
   * it matches. Unmatched events (wrong session, unknown id, or a side that already went
   * terminal) are dropped silently -- never throws, matching the stream-reconciliation
   * forward-compatibility rule the rest of this directory already follows. */
  ingestChatEvent(payload: CompareChatEventPayload): void {
    const session = this.session;
    if (session === null) {
      return;
    }
    const sideId = this.resolveSideId(payload);
    if (sideId === null) {
      return;
    }
    const side = getSide(session.model, sideId);
    if (isSideTerminal(side)) {
      return;
    }

    switch (payload.state) {
      case "delta": {
        const nextText = payload.text !== undefined ? payload.text : side.text + (payload.delta ?? "");
        this.updateSide(sideId, (s) => ({ ...s, text: nextText }));
        return;
      }
      case "final": {
        const nextText = payload.text !== undefined ? payload.text : side.text;
        this.updateSide(sideId, (s) => ({ ...s, text: nextText, status: "complete" }));
        return;
      }
      case "aborted": {
        // Terminal no matter what streamed so far -- `canKeepSide` already requires
        // `"complete"`, so an aborted side can never be the one kept; the streamed text is
        // preserved (not cleared) purely so it remains visible for comparison.
        this.updateSide(sideId, (s) => ({ ...s, status: "error", errorMessage: "已停止" }));
        return;
      }
      case "error": {
        this.updateSide(sideId, (s) => ({ ...s, status: "error", errorMessage: payload.errorMessage ?? "出错" }));
        return;
      }
      default:
        break;
    }
  }

  /** Stops exactly one side's run (`chat.abort` scoped by `runId`); the other side's run is
   * untouched and keeps streaming. A duplicate call on an already-terminal side is a silent
   * no-op. */
  abortSide(sideId: CompareSideId): void {
    const session = this.session;
    if (session === null) {
      return;
    }
    const side = getSide(session.model, sideId);
    if (isSideTerminal(side) || session.stopping.has(sideId)) {
      return;
    }
    session.stopping.add(sideId);
    const runId = session.runIds[sideId] ?? session.idempotencyKeys[sideId];
    void this.rpc
      .request("chat.abort", { sessionKey: session.sessionKey, runId })
      .then((result) => {
        // An acknowledged abort may have matched no run. Its final event can still arrive.
        if (result && typeof result === "object" && "aborted" in result && result.aborted === false) {
          return;
        }
        if (this.disposed || this.session !== session) {
          return;
        }
        this.updateSide(sideId, (s) => (isSideTerminal(s) ? s : { ...s, status: "error", errorMessage: "已停止" }));
      })
      .catch(() => {
        // Safe fallback: no error-surfacing UI slot for a failed abort, matching
        // `bindLiveShellActions`'s own `handleAbortTurn` contract in main.ts.
      })
      .finally(() => {
        session.stopping.delete(sideId);
      });
  }

  /** Stops both sides. Each call is independent and safely skips a side that is already terminal. */
  abortAll(): void {
    this.abortSide("a");
    this.abortSide("b");
  }

  /** Records the user's choice once both sides are terminal. Throws (and records nothing) if
   * either side is still streaming, or if there is no active session to resolve. */
  resolve(resolution: CompareResolution): void {
    const session = this.session;
    if (session === null) {
      throw new Error("没有正在进行的并排比较");
    }
    if (!canResolve(session.model)) {
      throw new Error("仍有一侧在生成中，无法选择");
    }
    const nextModel =
      resolution.kind === "keep" ? resolveKeepSide(session.model, resolution.sideId) : resolveDiscardBoth(session.model);
    if (nextModel.resolution === null) {
      throw new Error("无法完成该选择");
    }
    session.model = nextModel;
    const keptSide = resolution.kind === "keep" ? resolution.sideId : null;
    this.onResolved?.({ resolution, keptSide, sessionKey: session.sessionKey });
    this.notify();
  }

  /** Clears a terminal (resolved, or every side aborted/errored/completed) session so the
   * composer can start a fresh one. Refuses while a side is still streaming. */
  reset(): void {
    const session = this.session;
    if (session === null) {
      return;
    }
    if (!bothSidesTerminal(session.model)) {
      throw new Error("仍有一侧在生成中，无法重置");
    }
    this.session = null;
    this.notify();
  }
}

export function createCompareLiveController(options: CompareLiveControllerOptions): CompareLiveController {
  return new CompareLiveController(options);
}
