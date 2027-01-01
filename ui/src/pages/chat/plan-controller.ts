/**
 * K6-15 plan: native runtime controller for the `pinkie.plan.get` RPC and
 * plan-refresh gateway events, built on the pure projection in
 * `plan-helpers.ts`.
 *
 * Coexistence: the legacy `laolao-plan.js` injection still renders the card
 * and installs `window.__pinkiePlan` until the visual cutover. This controller
 * is a zero-side-effect no-op while a foreign legacy bridge is present; it
 * adds no DOM observer/CSS and no `window.__*` globals of its own. Cross-module
 * consumers can reach the pure helpers through `window.Pinkie.enginesSync.plan`.
 */
import { areUiSessionKeysEquivalent } from "../../lib/sessions/session-key.ts";
import { isPlanGatewayEvent, type PlanData } from "./plan-helpers.ts";

/** The plan continuation starts about a second after a turn ends: do not call that stopped. */
export const PLAN_GRACE_MS = 2_500;
/** A run that has said nothing for this long lost its end event. */
const PLAN_QUIET_MS = 900_000;

function sameSessionKey(a: string, b: string): boolean {
  return a === b || areUiSessionKeysEquivalent(a, b);
}

function canonicalPlanSessionKey(key: string): string {
  return key.trim() === "main" ? "agent:main:main" : key;
}

export type PlanRequest = <T = unknown>(
  method: string,
  params?: Record<string, unknown>,
) => Promise<T>;

export interface PlanControllerOptions {
  getSessionKey: () => string;
  isConnected: () => boolean;
  request: PlanRequest;
  /** False when the pane DOM has been detached (legacy checks `isConnected`). */
  isHostConnected?: () => boolean;
  /** Override legacy-presence detection (tests / explicit cutover). */
  legacyActive?: () => boolean;
  /** Called after a fetch stores a plan, or a session switch clears it (the card repaints). */
  onChange?: (plan: PlanData | null) => void;
  /** A run in this conversation was stopped or failed. */
  onRunStopped?: () => void;
}

export interface PlanController {
  refresh: () => Promise<void>;
  getPlan: () => PlanData | null;
  recentPlan: (key: string) => PlanData | null | undefined;
  handleGatewayEvent: (payload: unknown) => void;
  handleSessionChange: (sessionKey: string) => void;
  /**
   * True while a run in this conversation is showing signs of life, including runs
   * the composer did not start (the plan continuation), and shortly after one ends.
   */
  runActive: () => boolean;
  isLegacyActive: () => boolean;
  dispose: () => void;
}

function defaultLegacyActive(): boolean {
  const scope = globalThis as Record<string, unknown>;
  for (const key of ["__pinkiePlan"]) {
    if (Object.hasOwn(scope, key)) {
      const value = scope[key];
      if (value !== undefined && value !== null) {
        return true;
      }
    }
  }
  const pinkie = scope["Pinkie"];
  if (pinkie && typeof pinkie === "object") {
    const value = (pinkie as Record<string, unknown>)["plan"];
    return value !== undefined && value !== null;
  }
  return false;
}

type PlanEvent = {
  event?: string;
  state?: string;
  stream?: string;
  name?: string;
  toolName?: string;
  sessionKey?: string;
  runId?: string;
  data?: { phase?: unknown; name?: unknown; toolName?: unknown } | null;
};

/**
 * Creates one controller per chat pane. `refresh()` is deliberately the only
 * RPC entry point; callers decide when to schedule it from their existing
 * lifecycle (connect, session switch, gateway event).
 */
export function createPlanController(options: PlanControllerOptions): PlanController {
  const isHostConnected = options.isHostConnected ?? (() => true);
  const legacyActive = options.legacyActive ?? defaultLegacyActive;
  let disposed = false;
  let currentKey = options.getSessionKey();
  let plan: PlanData | null = null;
  let fetchedAt: number | undefined;
  let pending: symbol | null = null;
  // A plan_update starts and finishes within one fetch: without a second pass
  // the card would keep showing the plan from before the step was ticked.
  let again = false;
  const running = new Map<string, number>();
  const over = new Set<string>();
  let graceUntil = 0;
  let graceTimer: ReturnType<typeof setTimeout> | undefined;

  const forgetRuns = () => {
    running.clear();
    graceUntil = 0;
    clearTimeout(graceTimer);
  };

  const trackRun = (event: PlanEvent): void => {
    const { runId, state, stream } = event;
    if (!runId) {
      return;
    }
    const chat = event.event === "chat";
    const phase = stream === "lifecycle" ? event.data?.phase : undefined;
    if ((chat && (state === "aborted" || state === "error")) || phase === "error") {
      running.delete(runId);
      over.add(runId);
      graceUntil = 0;
      clearTimeout(graceTimer);
      options.onRunStopped?.();
      options.onChange?.(plan);
      return;
    }
    if ((chat && state === "final") || phase === "end") {
      over.add(runId);
      if (running.delete(runId) && running.size === 0) {
        graceUntil = Date.now() + PLAN_GRACE_MS;
        clearTimeout(graceTimer);
        graceTimer = setTimeout(() => options.onChange?.(plan), PLAN_GRACE_MS + 50);
      }
      return;
    }
    // Late events of a finished run must not bring it back.
    const alive = (chat && state === "delta") || stream === "tool" || stream === "assistant";
    if ((alive || phase === "start") && !over.has(runId)) {
      const wasIdle = running.size === 0;
      running.set(runId, Date.now());
      if (wasIdle) {
        options.onChange?.(plan);
      }
    }
  };

  const refresh = async (): Promise<void> => {
    if (disposed || legacyActive() || pending || !options.isConnected() || !isHostConnected()) {
      return;
    }
    const key = options.getSessionKey();
    if (!key) {
      return;
    }
    const request = Symbol();
    pending = request;
    fetchedAt = undefined;
    again = false;
    try {
      const result = await options.request<{ plan?: PlanData } | null>("pinkie.plan.get", {
        sessionKey: canonicalPlanSessionKey(key),
      });
      // Ignore stale responses after a session switch or teardown.
      if (
        pending === request &&
        !disposed &&
        sameSessionKey(key, currentKey) &&
        sameSessionKey(key, options.getSessionKey()) &&
        isHostConnected()
      ) {
        plan = result?.plan ?? null;
        fetchedAt = Date.now();
        options.onChange?.(plan);
      }
    } catch {
      // Older gateways have no plan support; chat continues normally.
    } finally {
      if (pending === request) {
        pending = null;
        if (again) {
          void refresh();
        }
      }
    }
  };

  const handleGatewayEvent = (payload: unknown): void => {
    if (disposed || legacyActive() || !payload || typeof payload !== "object") {
      return;
    }
    const event = payload as PlanEvent;
    if (event.sessionKey && sameSessionKey(event.sessionKey, currentKey)) {
      trackRun(event);
    }
    if (!isPlanGatewayEvent(event)) {
      return;
    }
    if (event.sessionKey && !sameSessionKey(event.sessionKey, currentKey)) {
      return;
    }
    if (pending) {
      again = true;
      return;
    }
    void refresh();
  };

  const handleSessionChange = (sessionKey: string): void => {
    if (sameSessionKey(sessionKey, currentKey)) {
      currentKey = sessionKey;
      return;
    }
    currentKey = sessionKey;
    fetchedAt = undefined;
    plan = null;
    pending = null;
    again = false;
    forgetRuns();
    if (!disposed) {
      options.onChange?.(null);
    }
  };

  return {
    refresh,
    getPlan: () => plan,
    // One session-selection poll follows the card read by up to a second.
    // null is a successful empty plan; undefined means the caller must read.
    recentPlan(key) {
      if (
        disposed ||
        pending ||
        fetchedAt === undefined ||
        !options.isConnected() ||
        !isHostConnected() ||
        key !== currentKey ||
        key !== options.getSessionKey()
      ) {
        return undefined;
      }
      const age = Date.now() - fetchedAt;
      return age >= 0 && age < 1500 ? plan : undefined;
    },
    handleGatewayEvent,
    handleSessionChange,
    runActive() {
      const now = Date.now();
      for (const [runId, seen] of running) {
        if (now - seen > PLAN_QUIET_MS) {
          running.delete(runId);
        }
      }
      return options.isConnected() && (running.size > 0 || now < graceUntil);
    },
    isLegacyActive: legacyActive,
    dispose: () => {
      disposed = true;
      plan = null;
      forgetRuns();
    },
  };
}
