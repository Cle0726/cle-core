// K8-3/K8-4 W-B-WIRE: pure projection functions mapping `BoardController`'s
// `MetreBoardSnapshotView` (and `MemoryEditorBridge`'s `MemoryItem[]`) onto the
// view-model props of the B2-B5 ensemble cards -- `metre-program-card`,
// `metre-waiting-card`, `metre-measures-patches-card`, `metre-board-controls`, and
// `metre-tuning-rehearsal-card`. Each function is a small, independently testable
// pure mapping: no DOM, no timers, no network. A field with no real data source
// anywhere in this repo yet (tempo tier / permission label are never instantiated
// at the `main.ts` model level; rehearsal history has no RPC at all) is left
// `null`/empty rather than fabricated -- the cards then show their own honest
// "尚未获取"/"暂无…" placeholder instead of invented content.

import type {
  MetreBoardPendingView,
  MetreBoardPendingSourceView,
  MetreBoardSnapshotView,
} from "../../controllers/board-controller.js";
import { projectedVoiceMark } from "./board-projection.js";
import type { MemoryItem } from "../memory-editor/memory-editor-state.js";
import type { ProgramStepItem, ProgramVoiceMetricItem } from "./metre-program-card.js";
import type { WaitingCardItem } from "./metre-waiting-card.js";
import type {
  EnsembleFileChangeItem,
  EnsembleMeasureItem,
} from "./metre-measures-patches-card.js";
import type { BoardControlVoice } from "./metre-board-controls.js";
import type { EnsembleMemoryEntry, EnsembleTuningSummary } from "./metre-tuning-rehearsal-card.js";

/** Voice title lookup by `threadId`, straight off the snapshot's own voices -- used to
 * label measures/patches/waiting rows with a human title instead of a bare thread id. */
export function buildVoiceTitleMap(
  snapshot: MetreBoardSnapshotView | null | undefined,
): ReadonlyMap<string, string> {
  const map = new Map<string, string>();
  for (const voice of snapshot?.voices ?? []) {
    map.set(voice.threadId, voice.title || voice.threadId);
  }
  return map;
}

/** Maps the snapshot's plan states to the labels understood by 节目单. */
export function projectProgramSteps(
  snapshot: MetreBoardSnapshotView | null | undefined,
): readonly ProgramStepItem[] {
  return (snapshot?.plan ?? []).map((step) => ({
    id: step.id,
    text: step.text,
    state: step.state === "completed" ? "done" : step.state === "in_progress" ? "active" : "pending",
  }));
}

/** Maps the snapshot's voices onto 节目单's compact per-voice metric strip. */
export function projectProgramVoiceMetrics(
  snapshot: MetreBoardSnapshotView | null | undefined,
): readonly ProgramVoiceMetricItem[] {
  return (snapshot?.voices ?? []).map((voice) => ({
    threadId: voice.threadId,
    title: voice.title,
    mark: projectedVoiceMark(voice),
    startedAt: voice.startedAt,
    endedAt: voice.endedAt,
    lastActiveAt: voice.lastActiveAt,
    doingText: voice.doingText,
    failReason: voice.failReason,
    usage: voice.usage,
  }));
}

function isAnswerableSource(
  source: MetreBoardPendingSourceView,
): source is "approval" | "user_question" {
  return source === "approval" || source === "user_question";
}

/** Maps the snapshot's pending list onto 等你's waiting items, attaching each a voice
 * title. Pending rows the transport layer could not classify (`"unknown"` source) are
 * dropped rather than mislabeled -- the real client never emits one today, but the type
 * allows it, so this stays defensive. */
export function projectWaitingCardItems(
  snapshot: MetreBoardSnapshotView | null | undefined,
): readonly WaitingCardItem[] {
  if (!snapshot) {
    return [];
  }
  const titles = buildVoiceTitleMap(snapshot);
  return snapshot.pending.filter((item): item is MetreBoardPendingView & { readonly source: "approval" | "user_question" } => isAnswerableSource(item.source)).map((item) => ({
    id: item.id,
    threadId: item.threadId,
    source: item.source,
    summary: item.summary,
    createdAt: item.createdAt,
    snapshotAt: snapshot.generatedAt,
    threadTitle: titles.get(item.threadId) ?? null,
  }));
}

/** Maps the snapshot's measures/changes onto 小节/改谱's props, attaching voice titles. */
export function projectMeasuresAndPatches(
  snapshot: MetreBoardSnapshotView | null | undefined,
): {
  readonly measures: readonly EnsembleMeasureItem[];
  readonly changes: readonly EnsembleFileChangeItem[];
  readonly voiceTitles: ReadonlyMap<string, string>;
} {
  return {
    measures: snapshot?.measures ?? [],
    changes: snapshot?.changes ?? [],
    voiceTitles: buildVoiceTitleMap(snapshot),
  };
}

/** Maps the snapshot's voices onto 调音卡控件 (B4/B5) 的 `BoardControlVoice` rows. */
export function projectBoardControlVoices(
  snapshot: MetreBoardSnapshotView | null | undefined,
): readonly BoardControlVoice[] {
  return (snapshot?.voices ?? []).map((voice) => ({
    threadId: voice.threadId,
    title: voice.title || voice.threadId,
    external: voice.external,
    running: projectedVoiceMark(voice) === "run",
  }));
}

/**
 * Builds 调音卡's ("tuning card") summary from the currently selected voice's real
 * `model` field and the board actions controller's real `paused` state. `tempoLabel`
 * and `permissionLabel` have no data source wired at the `main.ts` model level yet
 * (`ComposerController`'s tempo tier and `safety-controller.ts`'s permission state are
 * never instantiated there) -- both stay `null` so the card shows its own honest
 * "尚未获取调音配置" placeholder instead of a fabricated label. Returns `null` only when
 * there is nothing real to show at all (no selected voice and no pause state supplied).
 */
export function projectTuningSummary(
  snapshot: MetreBoardSnapshotView | null | undefined,
  selectedKey: string | null,
  paused?: boolean,
): EnsembleTuningSummary | null {
  const voice = snapshot?.voices.find((item) => item.threadId === selectedKey) ?? null;
  if (!voice && paused === undefined) {
    return null;
  }
  return {
    model: voice?.model ?? null,
    tempoLabel: null,
    permissionLabel: null,
    paused,
  };
}

/** Maps `MemoryEditorBridge`'s real `MemoryItem[]` onto 调音卡's project-memory list. */
export function projectMemoryEntries(
  items: readonly MemoryItem[],
): readonly EnsembleMemoryEntry[] {
  return items.map((item) => ({
    id: item.id,
    key: item.categoryName,
    summary: item.text,
    updatedAt: item.updatedAt,
  }));
}
