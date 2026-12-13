// K8-3 assembly/orchestration layer: a single pure-state controller that wires
// together the already-merged transport clients (`gateway-client.ts`,
// `thread-stream-client.ts`, `bridge-client.ts`) and the pure projections
// (`state/thread-store.ts`, `state/connection-state.ts` -- the latter is the
// decision model behind `components/offline/metre-offline-banner.ts`) into one
// connection lifecycle, so `metre-app.ts` (a later PR) has a single surface to
// depend on instead of five.
//
// Scope note: this file and its sibling test are the full extent of this PR.
// It is intentionally not wired into `metre-app.ts`, any `components/` source,
// or the legacy Control UI -- that integration lands with later K8-3 pane
// work. Zero DOM access, zero third-party brand names.
//
// Responsibilities:
//  1. Connection lifecycle: maps the underlying GatewayClient 4-state
//     machine onto the shared, already-merged ConnectionModel (online /
//     reconnecting / offline), reproducing its exponential-backoff attempt
//     counter purely from observed state transitions (no access to the
//     clients own private fields) so the reconnect countdown shown by the
//     offline banner stays accurate without this module reaching into
//     GatewayClient internals.
//  2. Write-guard degrade: exposes getWriteGuard() (from connection-state.ts)
//     so every write action funnels through one guard, with a Chinese reason,
//     while not connected.
//  3. Reconnect auto-realignment: every tracked thread is re-synced via
//     ThreadStreamClient.sync (which issues thread.events.replay
//     (afterSequence)) whenever the gateway reaches connected, including
//     after a reconnect -- callers never have to remember to re-request
//     replay themselves.
//  4. External engine bridge call routing: constructs the AgentsBridgeClient
//     itself, supplying this controllers own mapped connection state as its
//     write-guard port, and re-exposes its methods so callers only ever talk
//     to one controller.
//  5. Reserved optional injection points: threadRpc (transport/thread-rpc-client.ts
//     merged via PR #266) and mapErrorToZh (future error-zh-mapper). Both are
//     accepted and exposed narrowly today without this controller wiring
//     threadRpc into any method -- actually consuming it is out of scope for
//     this PR and lands with later K8-3 assembly work.

import {
  AgentsBridgeClient,
  type AgentsBridgeClientPorts,
  type BridgeApprovalResolution,
  type BridgeConnectionState,
  type ExternalSessionSnapshot,
  type LegacyEngineAvailability,
  type RespondBridgeApprovalParams,
  type SendBridgeTurnParams,
  type StartBridgeSessionParams,
  type StopBridgeSessionOptions,
} from "../transport/bridge-client.js";
import {
  RECONNECT_BASE_DELAY_MS,
  RECONNECT_MAX_DELAY_MS,
  type GatewayConnectionState,
} from "../transport/gateway-client.js";
import { ThreadStreamClient, type ThreadStreamState } from "../transport/thread-stream-client.js";
import type { ThreadEventEnvelope } from "../transport/rpc-types.js";
import {
  INITIAL_CONNECTION_MODEL,
  goOffline,
  goOnline,
  startReconnecting,
  writeGuard,
  type ConnectionModel,
  type WriteGuardResult,
} from "../state/connection-state.js";
import { projectTurnItems, type ThreadTurnItem } from "../state/thread-store.js";

/**
 * Subset of GatewayClients public surface this controller depends on.
 * A real GatewayClient instance satisfies this structurally with no
 * modification; tests supply a lightweight fake instead of constructing a
 * real socket-backed client.
 */
export interface RuntimeGatewayPort {
  getState(): GatewayConnectionState;
  onState(listener: (state: GatewayConnectionState) => void): () => void;
  onThreadEvent(listener: (envelope: ThreadEventEnvelope) => void): () => void;
  request(method: string, params?: Readonly<Record<string, unknown>>): Promise<unknown>;
  start(): void;
  stop(): void;
}

/** Reserved for transport/thread-rpc-client.ts (merged via PR #266); not yet wired into this controller. */
export interface RuntimeThreadRpcPort {
  request(method: string, params?: Readonly<Record<string, unknown>>): Promise<unknown>;
}

export interface MetreRuntimeControllerPorts {
  readonly gateway: RuntimeGatewayPort;
  /** Caller-supplied clock so reconnect-countdown math is deterministic in tests; defaults to wall-clock time. */
  readonly now?: () => number;
  readonly maxRetainedEventsPerThread?: number;
  readonly reconnectBaseDelayMs?: number;
  readonly reconnectMaxDelayMs?: number;
  /** Reserved injection point: transport/thread-rpc-client.ts has landed (PR #266) but is not yet consumed here. */
  readonly threadRpc?: RuntimeThreadRpcPort;
  /** Reserved injection point: not yet merged. When absent, bridge errors fall back to their own .message. */
  readonly mapErrorToZh?: (error: unknown) => string;
}

function computeReconnectDelayMs(attemptIndex: number, baseMs: number, maxMs: number): number {
  return Math.min(maxMs, baseMs * 2 ** Math.min(attemptIndex, 10));
}

/**
 * Unified orchestration controller for the K8-3 Metre runtime. Pure in the
 * sense that every state transition is computed by the already-pure
 * connection-state.ts / thread-store.ts functions; this class only wires
 * side-effecting ports together and tracks the minimal mutable bookkeeping
 * (which threads are attached, the reconnect-attempt counter) needed to do
 * so.
 */
export class MetreRuntimeController {
  private readonly gateway: RuntimeGatewayPort;
  private readonly threadStream: ThreadStreamClient;
  private readonly bridge: AgentsBridgeClient;
  private readonly now: () => number;
  private readonly reconnectBaseDelayMs: number;
  private readonly reconnectMaxDelayMs: number;
  private readonly threadRpc: RuntimeThreadRpcPort | null;
  private readonly mapErrorToZh: ((error: unknown) => string) | undefined;

  private readonly trackedThreadIds = new Set<string>();
  private readonly modelListeners = new Set<(model: ConnectionModel) => void>();
  private connectionModel: ConnectionModel;
  private reconnectAttempt = 0;
  private disposed = false;
  private readonly unsubscribeState: () => void;
  private readonly unsubscribeThreadEvent: () => void;

  constructor(ports: MetreRuntimeControllerPorts) {
    this.gateway = ports.gateway;
    this.now = ports.now ?? (() => Date.now());
    this.reconnectBaseDelayMs = ports.reconnectBaseDelayMs ?? RECONNECT_BASE_DELAY_MS;
    this.reconnectMaxDelayMs = ports.reconnectMaxDelayMs ?? RECONNECT_MAX_DELAY_MS;
    this.threadRpc = ports.threadRpc ?? null;
    this.mapErrorToZh = ports.mapErrorToZh;

    this.threadStream = new ThreadStreamClient({
      rpc: this.gateway,
      ...(ports.maxRetainedEventsPerThread !== undefined
        ? { maxRetainedEvents: ports.maxRetainedEventsPerThread }
        : {}),
    });
    const bridgePorts: AgentsBridgeClientPorts = {
      rpc: this.gateway,
      getConnectionState: (): BridgeConnectionState => this.gateway.getState(),
    };
    this.bridge = new AgentsBridgeClient(bridgePorts);

    this.connectionModel = INITIAL_CONNECTION_MODEL;
    this.unsubscribeState = this.gateway.onState((state) => this.handleGatewayState(state));
    this.unsubscribeThreadEvent = this.gateway.onThreadEvent((envelope) =>
      this.threadStream.ingestLive(envelope),
    );
    // Seed from current state without relying on an initial listener firing
    // (GatewayClient only notifies listeners on a transition, never on attach).
    this.handleGatewayState(this.gateway.getState());
  }

  // --- Connection lifecycle -------------------------------------------------

  start(): void {
    this.gateway.start();
  }

  stop(): void {
    this.gateway.stop();
  }

  dispose(): void {
    if (this.disposed) {
      return;
    }
    this.disposed = true;
    this.unsubscribeState();
    this.unsubscribeThreadEvent();
    this.modelListeners.clear();
    this.trackedThreadIds.clear();
  }

  getConnectionModel(): ConnectionModel {
    return this.connectionModel;
  }

  isConnected(): boolean {
    return this.connectionModel.status === "online";
  }

  getWriteGuard(): WriteGuardResult {
    return writeGuard(this.connectionModel.status);
  }

  onConnectionModelChange(listener: (model: ConnectionModel) => void): () => void {
    this.modelListeners.add(listener);
    return () => this.modelListeners.delete(listener);
  }

  private handleGatewayState(state: GatewayConnectionState): void {
    switch (state) {
      case "connected": {
        this.reconnectAttempt = 0;
        this.connectionModel = goOnline();
        this.resyncTrackedThreads();
        break;
      }
      case "reconnecting": {
        const delay = computeReconnectDelayMs(
          this.reconnectAttempt,
          this.reconnectBaseDelayMs,
          this.reconnectMaxDelayMs,
        );
        this.reconnectAttempt += 1;
        this.connectionModel = startReconnecting(this.reconnectAttempt, this.now() + delay);
        break;
      }
      default: {
        this.reconnectAttempt = 0;
        this.connectionModel = goOffline(this.connectionModel);
        break;
      }
    }
    for (const listener of this.modelListeners) {
      listener(this.connectionModel);
    }
  }

  // --- Thread timeline (transport/thread-stream-client.ts + state/thread-store.ts) ------------

  /** Registers a thread for tracking and performs its initial replay. Live events are always buffered regardless of tracking. */
  async attachThread(threadId: string): Promise<ThreadStreamState | null> {
    // Track the same key that ThreadStreamClient.sync uses for its replay cursor.
    const key = threadId.trim();
    if (!key) {
      return null;
    }
    this.trackedThreadIds.add(key);
    return this.threadStream.sync(key);
  }

  /** Stops auto-resyncing this thread on reconnect. Does not discard already-retained events. */
  detachThread(threadId: string): void {
    this.trackedThreadIds.delete(threadId.trim());
  }

  getTurnItems(threadId: string): readonly ThreadTurnItem[] {
    return projectTurnItems(this.getThreadStreamState(threadId).events);
  }

  getThreadStreamState(threadId: string): ThreadStreamState {
    return this.threadStream.getState(threadId.trim());
  }

  private resyncTrackedThreads(): void {
    for (const threadId of this.trackedThreadIds) {
      void this.threadStream.sync(threadId);
    }
  }

  // --- External engine bridge call routing (transport/bridge-client.ts) ----

  bridgeStart(params: StartBridgeSessionParams): Promise<ExternalSessionSnapshot> {
    return this.bridge.start(params);
  }

  bridgeSendTurn(params: SendBridgeTurnParams): Promise<unknown> {
    return this.bridge.sendTurn(params);
  }

  bridgeStop(threadId: string, options?: StopBridgeSessionOptions): Promise<ExternalSessionSnapshot> {
    return this.bridge.stop(threadId, options);
  }

  bridgeRespondApproval(params: RespondBridgeApprovalParams): Promise<BridgeApprovalResolution> {
    return this.bridge.respondApproval(params);
  }

  bridgeGetSession(threadId: string): Promise<ExternalSessionSnapshot | null> {
    return this.bridge.getSession(threadId);
  }

  bridgeListSessions(): Promise<readonly ExternalSessionSnapshot[]> {
    return this.bridge.listSessions();
  }

  bridgeGetLegacyAvailability(): Promise<LegacyEngineAvailability | null> {
    return this.bridge.getLegacyAvailability();
  }

  /** Chinese-language description of a bridge-call failure. Uses mapErrorToZh when injected, else the errors own .message (bridge-client.ts already localizes its own thrown reasons). */
  describeBridgeError(error: unknown): string {
    if (this.mapErrorToZh) {
      return this.mapErrorToZh(error);
    }
    return error instanceof Error ? error.message : String(error);
  }

  // --- Reserved injection points ---------------------------------------------

  /** True once a caller injects a thread-rpc port (transport/thread-rpc-client.ts merged via PR #266, but no caller wires it in yet); always false otherwise. */
  hasThreadRpc(): boolean {
    return this.threadRpc !== null;
  }
}
