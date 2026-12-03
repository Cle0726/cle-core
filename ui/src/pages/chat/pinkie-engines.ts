/**
 * K6 unified Control UI pure-engine barrel and capability manifest.
 *
 * Exposes all twelve migrated K6 pure engines (K6-1 through K6-12) under clean,
 * collision-free namespaces alongside a frozen capability manifest so Control UI
 * components and downstream shells can detect and consume native C.le. Core UI
 * logic without touching DOM globals or duplicating injection scripts.
 */
import * as sessionTitles from "../../lib/session-titles.ts";
import * as chatResume from "./chat-resume.ts";
import * as contextCompaction from "./context-compaction.ts";
import * as deepThink from "./deep-think-helpers.ts";
import * as messageActions from "./message-actions-helpers.ts";
import * as modelDisplay from "./model-display.ts";
import * as modelFamilyFolding from "./model-family-folding.ts";
import * as processCard from "./process-card-helpers.ts";
import * as runStatusDescribe from "./run-status-describe.ts";
import * as sessionBoard from "./session-board-data.ts";
import * as sideBySide from "./side-by-side-helpers.ts";
import * as toolStreamDisplay from "./tool-stream-display.ts";

export {
  chatResume,
  sessionTitles,
  contextCompaction,
  toolStreamDisplay,
  modelDisplay,
  messageActions,
  deepThink,
  sideBySide,
  sessionBoard,
  runStatusDescribe,
  modelFamilyFolding,
  processCard,
};

export const CLE_CORE_UI_ENGINES = Object.freeze([
  "chat-resume",
  "session-titles",
  "context-compaction",
  "tool-stream-display",
  "model-display",
  "message-actions",
  "deep-think",
  "side-by-side",
  "session-board",
  "run-status-describe",
  "model-family-folding",
  "process-card",
] as const);

export type CleCoreUiEngineId = (typeof CLE_CORE_UI_ENGINES)[number];

export const CLE_CORE_UI_ENGINE_MAP = Object.freeze({
  "chat-resume": chatResume,
  "session-titles": sessionTitles,
  "context-compaction": contextCompaction,
  "tool-stream-display": toolStreamDisplay,
  "model-display": modelDisplay,
  "message-actions": messageActions,
  "deep-think": deepThink,
  "side-by-side": sideBySide,
  "session-board": sessionBoard,
  "run-status-describe": runStatusDescribe,
  "model-family-folding": modelFamilyFolding,
  "process-card": processCard,
} as const);

export function hasCleCoreUiEngine(id: string): id is CleCoreUiEngineId {
  return (CLE_CORE_UI_ENGINES as readonly string[]).includes(id);
}
