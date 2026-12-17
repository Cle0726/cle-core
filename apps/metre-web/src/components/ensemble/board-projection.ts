// Pure ensemble-board projection extracted from metre-app.ts (W0, K8-3
// dispatch 12-07): maps either a `#342`/`#349` `MetreBoardSnapshotView` or
// an already-shaped `EnsembleBoardModel` onto `<metre-ensemble-board>`'s
// view model; null/undefined cleanly degrades to an empty board without
// fabricating data.

import type { MetreBoardSnapshotView } from "../../controllers/board-controller.js";
import type { EnsembleBoardModel, EnsembleVoiceView } from "./metre-ensemble-board.js";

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

// The gateway counts a run with an end timestamp as settled even when
// its historical activity mark is still "run".
export function projectedVoiceMark(
  voice: Pick<EnsembleVoiceView, "mark" | "endedAt">,
): EnsembleVoiceView["mark"] {
  return voice.mark === "run" && voice.endedAt != null ? "done" : voice.mark;
}

// Let the board's existing null fallback name the external badge and its list option.
function needsProviderFallback(voice: EnsembleVoiceView): boolean {
  return voice.external && voice.provider?.trim() === "";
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
    if (!source.voices.some((voice) => needsProviderFallback(voice) || projectedVoiceMark(voice) !== voice.mark)) {
      return source;
    }
    return {
      ...source,
      voices: source.voices.map((voice) => {
        const mark = projectedVoiceMark(voice);
        const provider = needsProviderFallback(voice) ? null : voice.provider;
        return mark === voice.mark && provider === voice.provider ? voice : { ...voice, mark, provider };
      }),
    };
  }
  return {
    voices: source.voices.map((voice) => ({
      threadId: voice.threadId,
      parentThreadId: voice.parentThreadId,
      title: voice.title,
      external: voice.external,
      provider: needsProviderFallback(voice) ? null : voice.provider,
      mark: projectedVoiceMark(voice),
      endedAt: voice.endedAt,
    })),
    pendingCount: source.pending.length,
    loading: false,
    stale: false,
  };
}
