// Pure ensemble-board projection extracted from metre-app.ts (W0, K8-3
// dispatch 12-07): maps either a `#342`/`#349` `MetreBoardSnapshotView` or
// an already-shaped `EnsembleBoardModel` onto `<metre-ensemble-board>`'s
// view model; null/undefined cleanly degrades to an empty board without
// fabricating data.

import type { MetreBoardSnapshotView } from "../../controllers/board-controller.js";
import type { EnsembleBoardModel } from "./metre-ensemble-board.js";

const EMPTY_ENSEMBLE_BOARD_MODEL: EnsembleBoardModel = Object.freeze({
  voices: [],
  pendingCount: 0,
  loading: false,
  stale: false,
});

function isEnsembleBoardModel(
  value: MetreBoardSnapshotView | EnsembleBoardModel,
): value is EnsembleBoardModel {
  return "pendingCount" in value && "loading" in value && "stale" in value;
}

/** Projects either a `#342`/`#349` `MetreBoardSnapshotView` or an already-shaped
 * `EnsembleBoardModel` onto `<metre-ensemble-board>`'s view model; null/undefined
 * cleanly degrades to an empty board without fabricating data. */
export function projectLiveEnsembleBoardModel(
  source: MetreBoardSnapshotView | EnsembleBoardModel | null | undefined,
): EnsembleBoardModel {
  if (!source) {
    return EMPTY_ENSEMBLE_BOARD_MODEL;
  }
  if (isEnsembleBoardModel(source)) {
    return source;
  }
  return {
    voices: source.voices.map((voice) => ({
      threadId: voice.threadId,
      parentThreadId: voice.parentThreadId,
      title: voice.title,
      external: voice.external,
      provider: voice.provider,
      mark: voice.mark,
      endedAt: voice.endedAt,
    })),
    pendingCount: source.pending.length,
    loading: false,
    stale: false,
  };
}
