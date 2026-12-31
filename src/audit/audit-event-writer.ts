/** Non-blocking worker-thread writer for Gateway audit metadata. */
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { Worker } from "node:worker_threads";
import { resolveStateDir } from "../config/paths.js";
import { OPENCLAW_SQLITE_BUSY_TIMEOUT_MS } from "../state/openclaw-state-db.js";
import type { AuditEventInput } from "./audit-event-types.js";

const MAX_PENDING_AUDIT_EVENTS = 4_096;
// The worker can be synchronously blocked inside SQLite's busy timeout. Keep
// shutdown beyond that window so a queued stop cannot kill an accepted write.
const AUDIT_WRITER_SHUTDOWN_TIMEOUT_MS = OPENCLAW_SQLITE_BUSY_TIMEOUT_MS + 5_000;
const AUDIT_WRITER_IDLE_TIMEOUT_MS = 60_000;
const AUDIT_WRITER_RESOURCE_LIMITS = {
  maxOldGenerationSizeMb: 48,
  maxYoungGenerationSizeMb: 4,
} as const;

type AuditWriterMessage =
  | { type: "ready" }
  | { type: "recorded" }
  | { type: "record-error"; error: string }
  | { type: "maintenance-error"; error: string }
  | { type: "stopped" };

export type AuditEventWriter = {
  ready: Promise<void>;
  record: (input: AuditEventInput) => boolean;
  stop: () => Promise<void>;
};

function resolveAuditEventWriterUrl(currentModuleUrl = import.meta.url): URL {
  const currentPath = fileURLToPath(currentModuleUrl);
  const normalized = currentPath.replaceAll(path.sep, "/");
  const distMarker = "/dist/";
  const distIndex = normalized.lastIndexOf(distMarker);
  if (distIndex >= 0) {
    const distRoot = currentPath.slice(0, distIndex + distMarker.length);
    return pathToFileURL(path.join(distRoot, "audit", "audit-event-writer.worker.js"));
  }
  const extension = path.extname(currentPath) || ".js";
  return new URL(`./audit-event-writer.worker${extension}`, currentModuleUrl);
}

/** Start one bounded, on-demand worker queue. SQLite contention never blocks
 * the agent-event callback, and idle periods release the worker isolate RAM. */
export function createAuditEventWriter(
  options: {
    stateDir?: string;
    maxPending?: number;
    workerUrl?: URL;
    idleTimeoutMs?: number;
    onError?: (error: string) => void;
  } = {},
): AuditEventWriter {
  const workerUrl = options.workerUrl ?? resolveAuditEventWriterUrl();
  const sourceWorkerExecArgv = workerUrl.pathname.endsWith(".ts") ? ["--import", "tsx"] : undefined;
  const maxPending = Math.max(1, Math.floor(options.maxPending ?? MAX_PENDING_AUDIT_EVENTS));
  const idleTimeoutMs =
    typeof options.idleTimeoutMs === "number" && Number.isFinite(options.idleTimeoutMs)
      ? Math.max(0, Math.floor(options.idleTimeoutMs))
      : AUDIT_WRITER_IDLE_TIMEOUT_MS;
  const stateDir = options.stateDir ?? resolveStateDir(process.env);

  let worker: Worker | undefined;
  let pending = 0;
  let stopped = false;
  let unavailable = false;
  let idleRetiring = false;
  let idleTimer: ReturnType<typeof setTimeout> | undefined;
  let resolveStop: (() => void) | undefined;
  let stopTimer: ReturnType<typeof setTimeout> | undefined;
  let queuedWhileRetiring: AuditEventInput[] = [];

  const fail = (error: unknown) => {
    options.onError?.(error instanceof Error ? error.message : String(error));
  };

  const clearIdleTimer = () => {
    if (idleTimer) {
      clearTimeout(idleTimer);
      idleTimer = undefined;
    }
  };

  const finishStop = () => {
    if (stopTimer) {
      clearTimeout(stopTimer);
      stopTimer = undefined;
    }
    const finish = resolveStop;
    resolveStop = undefined;
    finish?.();
  };

  const scheduleIdleRetire = () => {
    clearIdleTimer();
    if (stopped || idleRetiring || !worker || pending > 0 || idleTimeoutMs <= 0) {
      return;
    }
    idleTimer = setTimeout(() => {
      idleTimer = undefined;
      if (stopped || idleRetiring || !worker || pending > 0) {
        return;
      }
      idleRetiring = true;
      try {
        // Node Worker.postMessage is not the browser Window API and has no targetOrigin.
        // oxlint-disable-next-line unicorn/require-post-message-target-origin
        worker.postMessage({ type: "stop" });
      } catch {
        const retiring = worker;
        worker = undefined;
        idleRetiring = false;
        void retiring?.terminate();
      }
    }, idleTimeoutMs);
    idleTimer.unref?.();
  };

  const flushQueuedToFreshWorker = () => {
    if (stopped || unavailable || queuedWhileRetiring.length === 0) {
      return;
    }
    const backlog = queuedWhileRetiring;
    queuedWhileRetiring = [];
    const active = ensureWorker();
    if (!active) {
      pending = Math.max(0, pending - backlog.length);
      return;
    }
    for (const item of backlog) {
      try {
        // Node Worker.postMessage is not the browser Window API and has no targetOrigin.
        // oxlint-disable-next-line unicorn/require-post-message-target-origin
        active.postMessage({ type: "record", input: item });
      } catch (error) {
        pending = Math.max(0, pending - 1);
        unavailable = true;
        fail(error);
      }
    }
  };

  const ensureWorker = (): Worker | undefined => {
    if (worker) {
      return worker;
    }
    if (stopped || unavailable) {
      return undefined;
    }
    let spawned: Worker;
    try {
      spawned = new Worker(workerUrl, {
        workerData: { stateDir },
        execArgv: sourceWorkerExecArgv,
        resourceLimits: AUDIT_WRITER_RESOURCE_LIMITS,
      });
    } catch (error) {
      unavailable = true;
      fail(error);
      return undefined;
    }
    spawned.unref?.();
    worker = spawned;

    spawned.on("message", (message: AuditWriterMessage) => {
      if (worker !== spawned && message.type !== "stopped") {
        return;
      }
      switch (message.type) {
        case "ready":
          return;
        case "recorded":
          pending = Math.max(0, pending - 1);
          scheduleIdleRetire();
          return;
        case "record-error":
          pending = Math.max(0, pending - 1);
          fail(message.error);
          scheduleIdleRetire();
          return;
        case "maintenance-error":
          fail(message.error);
          return;
        case "stopped": {
          const wasIdleRetiring = idleRetiring && !stopped;
          if (worker === spawned) {
            worker = undefined;
          }
          idleRetiring = false;
          if (wasIdleRetiring) {
            flushQueuedToFreshWorker();
            return;
          }
          pending = 0;
          finishStop();
        }
      }
    });
    spawned.on("error", (error) => {
      if (worker === spawned) {
        worker = undefined;
      }
      idleRetiring = false;
      unavailable = true;
      fail(error);
      finishStop();
    });
    spawned.on("exit", (code) => {
      const wasIdleRetiring = idleRetiring && !stopped;
      if (worker === spawned) {
        worker = undefined;
      }
      idleRetiring = false;
      if (wasIdleRetiring) {
        flushQueuedToFreshWorker();
        return;
      }
      if (!stopped) {
        unavailable = true;
        fail(`audit event writer exited with code ${code}`);
      }
      finishStop();
    });
    return spawned;
  };

  return {
    ready: Promise.resolve(),
    record: (input) => {
      if (stopped || unavailable || pending >= maxPending) {
        if (!stopped) {
          fail(
            unavailable
              ? "audit event writer is unavailable; dropping metadata"
              : `audit event queue is full (${maxPending}); dropping metadata`,
          );
        }
        return false;
      }
      clearIdleTimer();
      pending += 1;
      if (idleRetiring) {
        queuedWhileRetiring.push(input);
        return true;
      }
      const active = ensureWorker();
      if (!active) {
        pending = Math.max(0, pending - 1);
        return false;
      }
      try {
        // Node Worker.postMessage is not the browser Window API and has no targetOrigin.
        // oxlint-disable-next-line unicorn/require-post-message-target-origin
        active.postMessage({ type: "record", input });
        return true;
      } catch (error) {
        pending = Math.max(0, pending - 1);
        unavailable = true;
        fail(error);
        return false;
      }
    },
    stop: async () => {
      if (stopped) {
        return;
      }
      stopped = true;
      clearIdleTimer();
      if (unavailable) {
        return;
      }
      if (idleRetiring && worker && queuedWhileRetiring.length > 0) {
        // Wait for retiring worker to close, then flush queued entries cleanly.
        const retiring = worker;
        await new Promise<void>((resolve) => {
          retiring.once("exit", () => resolve());
          retiring.once("message", (m: AuditWriterMessage) => {
            if (m.type === "stopped") {
              resolve();
            }
          });
        });
        const backlog = queuedWhileRetiring;
        queuedWhileRetiring = [];
        stopped = false;
        const fresh = ensureWorker();
        stopped = true;
        if (fresh) {
          for (const item of backlog) {
            // oxlint-disable-next-line unicorn/require-post-message-target-origin
            fresh.postMessage({ type: "record", input: item });
          }
        }
      }
      const active = worker;
      if (!active) {
        return;
      }
      await new Promise<void>((resolve) => {
        resolveStop = resolve;
        stopTimer = setTimeout(() => {
          fail("audit event writer shutdown timed out; pending metadata may be lost");
          void active.terminate();
          finishStop();
        }, AUDIT_WRITER_SHUTDOWN_TIMEOUT_MS);
        try {
          if (!idleRetiring) {
            // Node Worker.postMessage is not the browser Window API and has no targetOrigin.
            // oxlint-disable-next-line unicorn/require-post-message-target-origin
            active.postMessage({ type: "stop" });
          }
        } catch (error) {
          fail(error);
          finishStop();
        }
      });
    },
  };
}

export const testApi = {
  auditWriterShutdownTimeoutMs: AUDIT_WRITER_SHUTDOWN_TIMEOUT_MS,
  auditWriterIdleTimeoutMs: AUDIT_WRITER_IDLE_TIMEOUT_MS,
  maxPendingAuditEvents: MAX_PENDING_AUDIT_EVENTS,
  resolveAuditEventWriterUrl,
};
