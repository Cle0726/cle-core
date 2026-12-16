/**
 * Wires the throttled `recap-telemetry-loader.ts` into the live shell:
 * derives the current local month, projects its snapshot onto the two
 * `<metre-app>` model fields (`recap`/`telemetrySummary`), and persists the
 * "dismissed this month's recap" choice from the `metre-recap-dismissed`
 * bubbled event.
 *
 * Zero DOM beyond the injected `target`/`storage` ports -- this module owns
 * no rendering, only the connect/throttle/dismiss glue used by the
 * live recap boot controller.
 */

import {
  createRecapTelemetryLoader,
  type RecapTelemetryLoader,
  type RecapTelemetryRpc,
  type RecapTelemetrySnapshot,
} from "./recap-telemetry-loader.js";
import type { RecapBarModel } from "../components/shell/metre-recap-bar-logic.js";
import type { MetreTelemetrySummary } from "../components/metre-app.js";
import type { StorageLike } from "../state/workspace-prefs-bridge.js";

export const RECAP_DISMISSED_MONTH_STORAGE_KEY = "pinkie.metre.recap.dismissedMonth";

/** Formats `now()` as a local-time `YYYY-MM` month key, matching the loader's `month` param. */
export function formatCurrentMonth(now: () => number = Date.now): string {
  const d = new Date(now());
  return String(d.getFullYear()) + "-" + String(d.getMonth() + 1).padStart(2, "0");
}

export interface RecapTelemetryModelFields {
  readonly recap: RecapBarModel | null;
  readonly telemetrySummary: MetreTelemetrySummary | null;
}

/**
 * Projects a loader snapshot onto the two `<metre-app>` model fields. Never
 * fabricates a zero: `telemetrySummary` is populated only when both
 * `usage` and `latency` were actually read from the RPC payload, and
 * `recap` is suppressed (not zeroed) once the current month was dismissed.
 */
export function projectRecapTelemetryModel(
  snapshot: RecapTelemetrySnapshot,
  options?: { readonly dismissed?: boolean },
): RecapTelemetryModelFields {
  const telemetrySummary =
    snapshot.telemetry.usage !== null && snapshot.telemetry.latency !== null
      ? { usage: snapshot.telemetry.usage, latency: snapshot.telemetry.latency, context: snapshot.telemetry.context }
      : null;
  return {
    recap: options?.dismissed ? null : snapshot.recap,
    telemetrySummary,
  };
}

/** Minimal structural event-target port -- satisfied by `<metre-app>` or any test double. */
export interface RecapTelemetryWireTarget {
  addEventListener(type: string, listener: EventListener): void;
  removeEventListener(type: string, listener: EventListener): void;
}

export interface BindRecapTelemetryOptions {
  readonly target: RecapTelemetryWireTarget;
  readonly rpc: RecapTelemetryRpc;
  readonly getConnectionState: () => string;
  readonly onChange: () => void;
  readonly storage?: StorageLike | null;
  readonly minIntervalMs?: number;
  readonly now?: () => number;
}

export interface RecapTelemetryWireHandle {
  getModelFields(): RecapTelemetryModelFields;
  getLoader(): RecapTelemetryLoader;
  syncSessions(sessionKeys: readonly string[], options?: { readonly force?: boolean }): Promise<void>;
  notifyConnected(): Promise<void>;
  notifyThreadEvent(): void;
  dispose(): void;
}

function readDismissedMonth(storage: StorageLike | null | undefined): string | null {
  try {
    return storage?.getItem(RECAP_DISMISSED_MONTH_STORAGE_KEY) ?? null;
  } catch {
    return null;
  }
}

function writeDismissedMonth(storage: StorageLike | null | undefined, month: string): void {
  try {
    storage?.setItem(RECAP_DISMISSED_MONTH_STORAGE_KEY, month);
  } catch {
    // Best-effort persistence only, matching workspace-prefs-bridge.ts's writeRaw contract.
  }
}

/** Binds the loader to the live gateway/connection lifecycle and the recap-dismiss event. */
export function bindRecapTelemetryLive(options: BindRecapTelemetryOptions): RecapTelemetryWireHandle {
  const now = options.now ?? (() => Date.now());
  let disposed = false;
  let dismissedMonth: string | null = readDismissedMonth(options.storage);
  let latestSessions: readonly string[] = [];

  const loader = createRecapTelemetryLoader({ rpc: options.rpc, minIntervalMs: options.minIntervalMs, now });
  const unsubscribe = loader.subscribe(() => {
    if (!disposed) {
      options.onChange();
    }
  });

  const handleDismissed: EventListener = () => {
    // The last loaded recap can still be visible after local midnight.
    const recap = loader.getSnapshot().recap;
    if (!recap) {
      return;
    }
    dismissedMonth = recap.month;
    writeDismissedMonth(options.storage, dismissedMonth);
    if (!disposed) {
      options.onChange();
    }
  };
  options.target.addEventListener("metre-recap-dismissed", handleDismissed);

  async function syncSessions(sessionKeys: readonly string[], opts?: { readonly force?: boolean }): Promise<void> {
    latestSessions = [...sessionKeys];
    if (disposed || options.getConnectionState() !== "connected") {
      return;
    }
    await loader.refresh({ sessions: latestSessions, month: formatCurrentMonth(now), force: opts?.force });
  }

  return {
    getModelFields: () => {
      const snapshot = loader.getSnapshot();
      return projectRecapTelemetryModel(snapshot, { dismissed: dismissedMonth === snapshot.recap?.month });
    },
    getLoader: () => loader,
    syncSessions,
    notifyConnected: () => syncSessions(latestSessions, { force: true }),
    notifyThreadEvent: () => {
      if (!disposed && options.getConnectionState() === "connected") {
        void loader.refresh({ sessions: latestSessions, month: formatCurrentMonth(now) });
      }
    },
    dispose: () => {
      disposed = true;
      options.target.removeEventListener("metre-recap-dismissed", handleDismissed);
      unsubscribe();
      loader.dispose();
    },
  };
}
