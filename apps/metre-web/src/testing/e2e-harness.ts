// K8-3 in-memory end-to-end harness: wires together the already-merged K8-3
// pure modules (thread-store, approval-queue-store, pane-split-store,
// score-store, connection-state, shortcut-router, focus-manager) behind one
// controllable mock gateway, so a scenario can exercise their cross-module
// contracts without a socket, a browser, or render timing.
//
// Pure TS: no DOM access, no real network/WebSocket, no third-party brand
// names, zero dependency on `ui/src/**`. `./scenarios.ts` and
// `./frozen-clock.ts` supply deterministic fixture data and timestamps this
// harness's scenarios can be built from; this file supplies the *behavior*
// (event delivery, disconnect/reconnect, multi-client fan-out, shortcut
// arbitration) those fixtures get exercised through.

import type {
  GatewayEventFrame,
  PendingRequestRecord,
  SessionRow,
  ThreadEventEnvelope,
} from "../transport/rpc-types.ts";
import { buildApprovalQueue, type ApprovalQueue } from "../components/approval/approval-queue-store.ts";
import { projectTurnItems, type ThreadTurnItem } from "../state/thread-store.ts";
import { buildScoreView, type ScoreView } from "../components/panes/score-store.ts";
import {
  computeSplitLayout,
  isOverlayClearOfTopbar,
  type SplitLayout,
} from "../components/panes/pane-split-store.ts";
import {
  INITIAL_CONNECTION_MODEL,
  canManualRetry,
  goOffline,
  goOnline,
  startReconnecting,
  type ConnectionModel,
  type ConnectionStatus,
} from "../state/connection-state.ts";
import {
  ShortcutRouter,
  type ShortcutAction,
  type ShortcutKeyEvent,
  type ShortcutLayerDescriptor,
  type ShortcutLayerId,
} from "../a11y/shortcut-router.ts";
import { FocusManager } from "../a11y/focus-manager.ts";

// ---------------------------------------------------------------------------
// Mock gateway
// ---------------------------------------------------------------------------

/** Minimal request port shape every K8-3 controller (approval/lock/bridge) is built against. */
export interface HarnessRequestPort {
  request(method: string, params?: Readonly<Record<string, unknown>>): Promise<unknown>;
}

export type MockRequestHandler = (
  params: Readonly<Record<string, unknown>> | undefined,
) => unknown | Promise<unknown>;

export interface HarnessRequestLogEntry {
  readonly method: string;
  readonly params: Readonly<Record<string, unknown>> | undefined;
}

/**
 * In-memory stand-in for `GatewayClient`. Exposes the same consumer-facing
 * surface every K8-3 controller is built against (`request`, `onThreadEvent`,
 * `onEvent`) without a socket: a scenario registers a handler per RPC method
 * and pushes events / connection-status transitions directly. `request()`
 * rejects while the mocked connection is offline, matching the real
 * gateway's write-guard contract (`connection-state.ts`).
 */
export class MockGatewayClient implements HarnessRequestPort {
  private readonly handlers = new Map<string, MockRequestHandler>();
  private readonly threadEventListeners = new Set<(envelope: ThreadEventEnvelope) => void>();
  private readonly eventListeners = new Set<(frame: GatewayEventFrame) => void>();
  private readonly statusListeners = new Set<(status: ConnectionStatus) => void>();
  private status: ConnectionStatus = "online";
  readonly requestLog: HarnessRequestLogEntry[] = [];

  /** Registers (or replaces) the handler for one RPC method. */
  onRequest(method: string, handler: MockRequestHandler): void {
    this.handlers.set(method, handler);
  }

  async request(method: string, params?: Readonly<Record<string, unknown>>): Promise<unknown> {
    this.requestLog.push({ method, params });
    if (this.status === "offline") {
      throw new Error(`gateway offline: ${method}`);
    }
    const handler = this.handlers.get(method);
    if (!handler) {
      throw new Error(`no mock handler registered for ${method}`);
    }
    return handler(params);
  }

  onThreadEvent(listener: (envelope: ThreadEventEnvelope) => void): () => void {
    this.threadEventListeners.add(listener);
    return () => this.threadEventListeners.delete(listener);
  }

  onEvent(listener: (frame: GatewayEventFrame) => void): () => void {
    this.eventListeners.add(listener);
    return () => this.eventListeners.delete(listener);
  }

  onConnectionStatus(listener: (status: ConnectionStatus) => void): () => void {
    this.statusListeners.add(listener);
    return () => this.statusListeners.delete(listener);
  }

  /** Pushes one thread-event envelope live to every subscriber (both `onEvent` and `onThreadEvent`). */
  pushThreadEvent(envelope: ThreadEventEnvelope): void {
    const frame: GatewayEventFrame = { type: "event", event: "thread.event", payload: envelope };
    for (const listener of this.eventListeners) {
      listener(frame);
    }
    for (const listener of this.threadEventListeners) {
      listener(envelope);
    }
  }

  get connectionStatus(): ConnectionStatus {
    return this.status;
  }

  /** Sets connection status and notifies listeners; a no-op when unchanged. */
  setConnectionStatus(status: ConnectionStatus): void {
    if (status === this.status) {
      return;
    }
    this.status = status;
    for (const listener of this.statusListeners) {
      listener(status);
    }
  }
}

// ---------------------------------------------------------------------------
// Disconnect / 30s-reconnect replay simulator
// ---------------------------------------------------------------------------

/**
 * Simulates a disconnect/reconnect cycle against one gateway: envelopes
 * pushed while offline are buffered (never delivered live, mirroring a
 * dropped socket) and handed back as a single replay batch on reconnect.
 * Tracks every envelope this subscriber has ever seen -- live or
 * replayed -- in delivery order, so a scenario can assert the resulting
 * `projectTurnItems` projection is identical to an uninterrupted delivery
 * of the same envelopes (K8-3 §5.3 `mw-offline-recover`).
 */
export class ReconnectReplaySimulator {
  private readonly buffered: ThreadEventEnvelope[] = [];
  private readonly received: ThreadEventEnvelope[] = [];
  private offline = false;
  private readonly unsubscribe: () => void;

  constructor(private readonly gateway: MockGatewayClient) {
    this.unsubscribe = gateway.onThreadEvent((envelope) => {
      (this.offline ? this.buffered : this.received).push(envelope);
    });
  }

  /** Drops the gateway offline; subsequent envelopes are buffered instead of delivered. */
  disconnect(): void {
    this.offline = true;
    this.gateway.setConnectionStatus("offline");
  }

  /** Reconnects and replays everything buffered while offline, in the order it was pushed. */
  reconnect(): readonly ThreadEventEnvelope[] {
    this.offline = false;
    const replayed = this.buffered.splice(0);
    this.received.push(...replayed);
    this.gateway.setConnectionStatus("online");
    return replayed;
  }

  /** Every envelope this subscriber has ever seen, live or replayed, in delivery order. */
  get deliveredEnvelopes(): readonly ThreadEventEnvelope[] {
    return this.received;
  }

  /** Projects everything delivered so far through the real `thread-store` projection. */
  projectTurnItems(): readonly ThreadTurnItem[] {
    return projectTurnItems(this.received);
  }

  dispose(): void {
    this.unsubscribe();
  }
}

// ---------------------------------------------------------------------------
// Dual-client same-session consistency validator
// ---------------------------------------------------------------------------

export interface DualClientConsistencyResult {
  readonly equal: boolean;
  readonly clientATurnItems: readonly ThreadTurnItem[];
  readonly clientBTurnItems: readonly ThreadTurnItem[];
}

// Compare JSON projections without sorting or rewriting them. Dense array indices
// are keys too, so order matters for lists but not for object members.
function sameProjection(left: readonly ThreadTurnItem[], right: readonly ThreadTurnItem[]): boolean {
  const pending: [unknown, unknown][] = [[left, right]];
  const seen = new WeakMap<object, WeakSet<object>>();
  for (let pair = pending.pop(); pair; pair = pending.pop()) {
    const [a, b] = pair;
    if (a === b) {
      continue;
    }
    if (a === null || b === null || typeof a !== "object" || typeof b !== "object") {
      return false;
    }
    if (Array.isArray(a) !== Array.isArray(b)) {
      return false;
    }
    const matches = seen.get(a) ?? new WeakSet<object>();
    if (matches.has(b)) {
      continue;
    }
    seen.set(a, matches.add(b));
    const keys = Object.keys(a);
    if (keys.length !== Object.keys(b).length) {
      return false;
    }
    for (const key of keys) {
      if (!Object.hasOwn(b, key)) {
        return false;
      }
      pending.push([(a as Record<string, unknown>)[key], (b as Record<string, unknown>)[key]]);
    }
  }
  return true;
}

/**
 * Feeds the same session's envelope stream to two independent client-side
 * logs -- optionally in different delivery order or chunking, simulating
 * two tabs/devices on the same session receiving the same broadcast at
 * different network paces -- then projects both through `projectTurnItems`
 * and compares the result for structural equality.
 */
export class DualClientConsistencyValidator {
  private readonly clientA: ThreadEventEnvelope[] = [];
  private readonly clientB: ThreadEventEnvelope[] = [];

  /** Delivers one envelope to client A only, client B only, or both (default both). */
  deliver(envelope: ThreadEventEnvelope, to: "a" | "b" | "both" = "both"): void {
    if (to !== "b") {
      this.clientA.push(envelope);
    }
    if (to !== "a") {
      this.clientB.push(envelope);
    }
  }

  check(): DualClientConsistencyResult {
    const clientATurnItems = projectTurnItems(this.clientA);
    const clientBTurnItems = projectTurnItems(this.clientB);
    return {
      equal: sameProjection(clientATurnItems, clientBTurnItems),
      clientATurnItems,
      clientBTurnItems,
    };
  }
}

// ---------------------------------------------------------------------------
// Shortcut-layer / focus-layer arbitration harness
// ---------------------------------------------------------------------------

/** The six layers a consumer registers explicitly; "ime" and "workspace" are resolved implicitly by the router. */
export type ExplicitShortcutLayerId = Exclude<ShortcutLayerId, "ime" | "workspace">;

export const EXPLICIT_SHORTCUT_LAYER_IDS: readonly ExplicitShortcutLayerId[] = [
  "lock-or-modal",
  "overlay",
  "workbench",
  "inline-edit",
  "assist",
  "side-pane",
];

export interface HarnessShortcutLayer {
  readonly id: ShortcutLayerId;
  readonly descriptor: ShortcutLayerDescriptor;
  /** Every action this layer's `handle()` was actually invoked with, in order. */
  readonly handledActions: ShortcutAction[];
  setActive(active: boolean): void;
  isActive(): boolean;
}

export interface HarnessShortcutLayerOptions {
  readonly handles?: boolean;
  readonly onHandle?: (action: ShortcutAction, event: ShortcutKeyEvent) => boolean;
}

/** Creates a recording shortcut layer: tracks every action it is asked to handle and starts inactive. */
export function createHarnessShortcutLayer(
  id: ShortcutLayerId,
  options: HarnessShortcutLayerOptions = {},
): HarnessShortcutLayer {
  let active = false;
  const handledActions: ShortcutAction[] = [];
  const descriptor: ShortcutLayerDescriptor = {
    id,
    isActive: () => active,
    handle: (action, event) => {
      handledActions.push(action);
      return options.onHandle ? options.onHandle(action, event) : options.handles ?? true;
    },
  };
  return {
    id,
    descriptor,
    handledActions,
    setActive: (next) => {
      active = next;
    },
    isActive: () => active,
  };
}

/**
 * Registers every explicit shortcut layer (6, plus the router's implicit
 * "ime"/"workspace" handling) on a fresh router, so a scenario can flip any
 * subset "active" and confirm the router's priority-1-to-8 "hit first
 * match, stop" contract holds even with every layer present at once --
 * not just the two layers a narrower unit test would register.
 */
export function registerAllExplicitLayers(
  router: ShortcutRouter,
  overrides: Partial<Record<ExplicitShortcutLayerId, HarnessShortcutLayerOptions>> = {},
): Readonly<Record<ExplicitShortcutLayerId, HarnessShortcutLayer>> {
  const layers = {} as Record<ExplicitShortcutLayerId, HarnessShortcutLayer>;
  for (const id of EXPLICIT_SHORTCUT_LAYER_IDS) {
    const layer = createHarnessShortcutLayer(id, overrides[id]);
    router.registerLayer(layer.descriptor);
    layers[id] = layer;
  }
  return Object.freeze(layers);
}

// ---------------------------------------------------------------------------
// Top-level facade
// ---------------------------------------------------------------------------

export interface MetreE2EHarnessOptions {
  readonly threadId?: string;
  readonly shortcutLayerOverrides?: Partial<Record<ExplicitShortcutLayerId, HarnessShortcutLayerOptions>>;
}

/**
 * Reusable in-memory fixture: a mock gateway, a reconnect-replay simulator
 * and a dual-client consistency validator wired to that same gateway, a
 * fully-registered shortcut router + focus manager, and thin pass-throughs
 * to the pure `approval-queue-store` / `score-store` / `pane-split-store`
 * projections -- so a scenario can exercise how the already-merged K8-3
 * modules behave together without a DOM, a socket, or render timing.
 */
export class MetreE2EHarness {
  readonly threadId: string;
  readonly gateway: MockGatewayClient;
  readonly reconnect: ReconnectReplaySimulator;
  readonly dualClient: DualClientConsistencyValidator;
  readonly shortcutRouter: ShortcutRouter;
  readonly focusManager: FocusManager;
  readonly shortcutLayers: Readonly<Record<ExplicitShortcutLayerId, HarnessShortcutLayer>>;
  private connection: ConnectionModel = INITIAL_CONNECTION_MODEL;

  constructor(options: MetreE2EHarnessOptions = {}) {
    this.threadId = options.threadId ?? "agent:main:main";
    this.gateway = new MockGatewayClient();
    this.reconnect = new ReconnectReplaySimulator(this.gateway);
    this.dualClient = new DualClientConsistencyValidator();
    this.shortcutRouter = new ShortcutRouter();
    this.focusManager = new FocusManager();
    this.shortcutLayers = registerAllExplicitLayers(this.shortcutRouter, options.shortcutLayerOverrides ?? {});
  }

  get connectionModel(): ConnectionModel {
    return this.connection;
  }

  get canRetryConnection(): boolean {
    return canManualRetry(this.connection);
  }

  /** Drops the mock gateway offline and starts buffering (K8-3 §5.3 `mw-offline-recover`). */
  disconnect(): void {
    this.connection = goOffline(this.connection);
    this.reconnect.disconnect();
  }

  /** Records one automatic reconnect attempt without resolving it yet. */
  beginReconnectAttempt(attempt: number, nextRetryAt: number | null): void {
    this.connection = startReconnecting(attempt, nextRetryAt);
  }

  /** Completes the reconnect: replays everything buffered offline and returns the connection to online. */
  completeReconnect(): readonly ThreadEventEnvelope[] {
    const replayed = this.reconnect.reconnect();
    this.connection = goOnline();
    return replayed;
  }

  /** Pushes one thread-event envelope live, mirroring it to the dual-client validator. */
  broadcastThreadEvent(envelope: ThreadEventEnvelope, to: "a" | "b" | "both" = "both"): void {
    this.gateway.pushThreadEvent(envelope);
    this.dualClient.deliver(envelope, to);
  }

  /** Merges one thread's own + descendant pending requests (K8-3 §3.2: a child session's approval floats up to its parent). */
  approvalQueueFor(
    own: readonly PendingRequestRecord[],
    descendants: readonly PendingRequestRecord[] = [],
  ): ApprovalQueue {
    return buildApprovalQueue(own, descendants);
  }

  /** Projects the parent's single "score" summary from sessions/events/pending across every child voice. */
  scoreViewFor(
    sessions: readonly SessionRow[],
    events: readonly ThreadEventEnvelope[],
    pending: readonly PendingRequestRecord[],
  ): ScoreView {
    return buildScoreView(sessions, events, pending);
  }

  /** Computes the panel split layout for a given room width (#834: the overlay must clear the topbar). */
  splitLayoutFor(room: number, savedWidth: number | null = null): SplitLayout {
    return computeSplitLayout(room, savedWidth);
  }

  /** Re-exports the #834 topbar-clearance guard so a scenario does not need a second import. */
  isOverlayClearOfTopbar(topbarHeight: number, overlayInsetTop: number): boolean {
    return isOverlayClearOfTopbar(topbarHeight, overlayInsetTop);
  }

  dispose(): void {
    this.reconnect.dispose();
  }
}
