/**
 * N11b metre-outputs runtime controller.
 *
 * Thin host for `lib/metre-outputs`: derives this session's "files written or
 * edited" rows from chat history, merged with artifact-library items, and
 * only notifies when the rows actually change. No DOM, no RPC, no window
 * globals; the history, artifact items and path resolver are supplied by the
 * chat pane.
 */

import {
  mergeOutputRows,
  sessionOutputs,
  type ArtifactItem,
  type HistoryItem,
  type OutputRow,
  type RelOf,
} from "../../lib/metre-outputs/index.ts";

export type MetreOutputsControllerOptions = {
  relOf?: RelOf;
  onChange?: (rows: readonly OutputRow[]) => void;
};

export type MetreOutputsControllerApi = {
  setHistory: (history: readonly HistoryItem[] | null | undefined) => void;
  setArtifacts: (items: readonly ArtifactItem[] | null | undefined) => void;
  getRows: () => readonly OutputRow[];
  dispose: () => void;
};

const identity: RelOf = (path) => path;

function signature(rows: readonly OutputRow[]): string {
  return rows
    .map((r) => `${r.path}\u0000${r.edits}\u0000${r.turns.join(",")}\u0000${r.artifact ? 1 : 0}`)
    .join("\u0001");
}

export function createMetreOutputsController(
  options: MetreOutputsControllerOptions = {},
): MetreOutputsControllerApi {
  const relOf = options.relOf ?? identity;
  let history: readonly HistoryItem[] = [];
  let artifacts: readonly ArtifactItem[] = [];
  let rows: readonly OutputRow[] = [];
  let lastSignature = "";
  let disposed = false;

  function recompute(): void {
    if (disposed) {
      return;
    }
    rows = mergeOutputRows(sessionOutputs([...history]), [...artifacts], relOf);
    const next = signature(rows);
    if (next === lastSignature) {
      return;
    }
    lastSignature = next;
    options.onChange?.(rows);
  }

  return {
    setHistory: (value) => {
      history = Array.isArray(value) ? value : [];
      recompute();
    },
    setArtifacts: (value) => {
      artifacts = Array.isArray(value) ? value : [];
      recompute();
    },
    getRows: () => rows,
    dispose: () => {
      disposed = true;
      rows = [];
      history = [];
      artifacts = [];
    },
  };
}
