/**
 * N11 metre-files runtime controller.
 *
 * Feeds gateway events into the pure decisions of `lib/metre-files` and keeps
 * the workbench's `WorkbenchHeldFiles.held` map in sync: a file a write tool
 * starts on is held read-only until the turn's lifecycle ends/errors or the
 * run view goes inactive. No DOM, no observers, no window globals.
 */

import {
  shouldReleaseOnLifecycle,
  shouldReleaseOnRunView,
  toolArgsOf,
  writeToolStartPath,
} from "../../lib/metre-files/index.ts";
import type { WorkbenchHeldFiles } from "../../lib/workbench/workbench.ts";

export const METRE_FILES_HELD_REASON = "Metre 正在写入";

export type MetreFilesGatewayPayload = {
  sessionKey?: unknown;
  stream?: unknown;
  data?: unknown;
};

export type MetreFilesControllerOptions = {
  tracker: WorkbenchHeldFiles;
  onChange?: (held: ReadonlyMap<string, string>) => void;
};

export type MetreFilesControllerApi = {
  handleGatewayEvent: (eventName: string, payload: MetreFilesGatewayPayload | null) => void;
  handleRunView: (liveActive: boolean | undefined) => void;
  releaseAll: () => void;
  dispose: () => void;
};

function str(value: unknown): string {
  return typeof value === "string" ? value : "";
}

export function createMetreFilesController(
  options: MetreFilesControllerOptions,
): MetreFilesControllerApi {
  const holding = new Set<string>();
  let disposed = false;

  function releaseAll(): void {
    if (holding.size === 0) {
      return;
    }
    for (const path of holding) {
      options.tracker.held.delete(path);
    }
    holding.clear();
    options.onChange?.(options.tracker.held);
  }

  function handleGatewayEvent(eventName: string, payload: MetreFilesGatewayPayload | null): void {
    if (disposed || !payload || (eventName !== "agent" && eventName !== "session.tool")) {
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
    const path = writeToolStartPath(stream, phase, toolName, toolArgsOf({ arguments: data.args }));
    if (path && !holding.has(path)) {
      holding.add(path);
      options.tracker.held.set(path, METRE_FILES_HELD_REASON);
      options.onChange?.(options.tracker.held);
    }
  }

  function handleRunView(liveActive: boolean | undefined): void {
    if (!disposed && shouldReleaseOnRunView(holding.size > 0, liveActive)) {
      releaseAll();
    }
  }

  return {
    handleGatewayEvent,
    handleRunView,
    releaseAll,
    dispose: () => {
      releaseAll();
      disposed = true;
    },
  };
}
