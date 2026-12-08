/**
 * N11 metre-files runtime controller.
 *
 * Feeds gateway events into the pure decisions of `lib/metre-files` and keeps
 * the workbench's public `held` map in sync: a file a write tool starts on is
 * held read-only until the turn's lifecycle ends/errors, the run view goes
 * inactive, or the session is switched.
 *
 * Dependency: the held map is NOT owned by this controller. It is read (never
 * created) from the workbench that is actually in use, i.e. the object
 * `window.__pinkieWorkbench` exposes (`held`, `rel`, `open`, `refresh`,
 * `state`). The native workbench has no holder of its own yet, so until that
 * object exposes `held` as a Map this controller is a no-op. This module adds
 * no `window.__*` global; the host injects a `getWorkbench` accessor.
 * Ported from super-pinkie `laolao-metre-files.js` (R5 ②).
 */

import {
  shouldReleaseOnLifecycle,
  shouldReleaseOnRunView,
  toolArgsOf,
  writeToolStartPath,
} from "../../lib/metre-files/index.ts";

export const METRE_FILES_HELD_REASON = "Metre 正在改这个文件，这一轮结束后可以编辑";

/** The subset of the workbench's public surface this controller touches. */
export type MetreFilesWorkbench = {
  held?: Map<string, string>;
  rel?: (path: string) => string;
  open?: (path: string, options?: { focus?: boolean; pinned?: boolean }) => unknown;
  refresh?: () => unknown;
  state?: { active?: string; visible?: boolean };
};

export type MetreFilesGatewayPayload = {
  sessionKey?: unknown;
  stream?: unknown;
  data?: unknown;
};

export type MetreFilesControllerOptions = {
  /** Returns the workbench in use (read-only access), or undefined if absent. */
  getWorkbench: () => MetreFilesWorkbench | undefined;
  /** True only while the UI is in Metre mode. */
  isMetre: () => boolean;
  /** The session this pane currently shows. */
  getSessionKey: () => string;
};

export type MetreFilesControllerApi = {
  handleGatewayEvent: (eventName: string, payload: MetreFilesGatewayPayload | null) => void;
  handleRunView: (liveActive: boolean | undefined) => void;
  handleSessionSelected: () => void;
  releaseAll: () => void;
  dispose: () => void;
};

function str(value: unknown): string {
  return typeof value === "string" ? value : "";
}

export function createMetreFilesController(
  options: MetreFilesControllerOptions,
): MetreFilesControllerApi {
  // Keys are exactly what was written into the workbench's held map (rel(path)).
  const holding = new Set<string>();
  let disposed = false;

  // Redraw the active tab so lock / notice bar / read-only state follow `held`.
  // focus:false — the user may be typing in the composer mid-turn.
  function redraw(bench: MetreFilesWorkbench): void {
    const active = bench.state?.active;
    if (active && bench.state?.visible) {
      void bench.open?.(active, { focus: false });
    }
  }

  function releaseAll(): void {
    if (holding.size === 0) {
      return;
    }
    const bench = options.getWorkbench();
    if (!bench?.held) {
      holding.clear();
      return;
    }
    for (const key of holding) {
      bench.held.delete(key);
    }
    holding.clear();
    redraw(bench);
    // Re-read from disk through the workbench's own mtime check.
    void bench.refresh?.();
  }

  function handleGatewayEvent(eventName: string, payload: MetreFilesGatewayPayload | null): void {
    if (disposed || !payload || (eventName !== "agent" && eventName !== "session.tool")) {
      return;
    }
    if (!options.isMetre()) {
      return;
    }
    const sessionKey = str(payload.sessionKey);
    if (sessionKey && sessionKey !== options.getSessionKey()) {
      return;
    }
    const stream = str(payload.stream);
    const data =
      payload.data && typeof payload.data === "object"
        ? (payload.data as Record<string, unknown>)
        : {};
    const phase = str(data.phase);
    if (shouldReleaseOnLifecycle(stream, phase)) {
      releaseAll();
      return;
    }
    const toolName = str(data.name) || str(data.toolName);
    const path = writeToolStartPath(
      stream,
      phase,
      toolName,
      toolArgsOf({ arguments: data.args ?? data.arguments ?? data.input }),
    );
    const bench = options.getWorkbench();
    if (!path || !(bench?.held instanceof Map)) {
      return;
    }
    const key = bench.rel ? bench.rel(path) : path;
    if (!key || holding.has(key)) {
      return;
    }
    holding.add(key);
    bench.held.set(key, METRE_FILES_HELD_REASON);
    redraw(bench);
  }

  function handleRunView(liveActive: boolean | undefined): void {
    if (!disposed && shouldReleaseOnRunView(holding.size > 0, liveActive)) {
      releaseAll();
    }
  }

  return {
    handleGatewayEvent,
    handleRunView,
    handleSessionSelected: () => {
      if (!disposed) {
        releaseAll();
      }
    },
    releaseAll,
    dispose: () => {
      releaseAll();
      disposed = true;
    },
  };
}
