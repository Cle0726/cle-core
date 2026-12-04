import * as friendlyError from "../../lib/friendly-error.ts";
/**
 * K6 unified Control UI pure-engine barrel and capability manifest.
 *
 * Exposes all migrated K6 pure engines (K6-1 through K6-19) under clean,
 * collision-free namespaces alongside a frozen capability manifest so Control UI
 * components and downstream shells can detect and consume native C.le. Core UI
 * logic without touching DOM globals or duplicating injection scripts.
 */
import * as laserSettings from "../../lib/laser-settings.ts";
import * as motionPreference from "../../lib/motion-preference.ts";
import * as motionTiming from "../../lib/motion-timing.ts";
import * as nightMode from "../../lib/night-mode.ts";
import * as pageWarmup from "../../lib/page-warmup.ts";
import * as perfKeys from "../../lib/perf-keys.ts";
import * as pinkieIcons from "../../lib/pinkie-icons.ts";
import * as platformSurface from "../../lib/platform-surface.ts";
import * as quietPacing from "../../lib/quiet-pacing.ts";
import * as sessionTitles from "../../lib/session-titles.ts";
import * as tuningConfig from "../../lib/tuning-config.ts";
import * as artifactDisplay from "./artifact-display.ts";
import * as biqiNotices from "./biqi-notices.ts";
import * as chatResume from "./chat-resume.ts";
import * as chatWhiteboard from "./chat-whiteboard.ts";
import * as checkpoint from "./checkpoint-helpers.ts";
import * as contextCompaction from "./context-compaction.ts";
import * as deepThink from "./deep-think-helpers.ts";
import * as firstPerson from "./first-person.ts";
import * as messageActions from "./message-actions-helpers.ts";
import * as modelDisplay from "./model-display.ts";
import * as modelFamilyFolding from "./model-family-folding.ts";
import * as processCard from "./process-card-helpers.ts";
import * as runStatusDescribe from "./run-status-describe.ts";
import * as sessionBoard from "./session-board-data.ts";
import * as sideBySide from "./side-by-side-helpers.ts";
import * as toolKind from "./tool-kind.ts";
import * as toolStreamDisplay from "./tool-stream-display.ts";
import { usageCacheBridge, registerUsageCacheMetrics } from "./usage-cache-bridge.ts";

export {
  chatResume,
  sessionTitles,
  checkpoint,
  usageCacheBridge,
  registerUsageCacheMetrics,
  artifactDisplay,
  contextCompaction,
  toolStreamDisplay,
  toolKind,
  modelDisplay,
  firstPerson,
  biqiNotices,
  motionPreference,
  friendlyError,
  tuningConfig,
  perfKeys,
  pageWarmup,
  nightMode,
  motionTiming,
  pinkieIcons,
  laserSettings,
  quietPacing,
  platformSurface,
  messageActions,
  deepThink,
  sideBySide,
  sessionBoard,
  runStatusDescribe,
  modelFamilyFolding,
  processCard,
};

export { chatWhiteboard as whiteboard };

export const CLE_CORE_UI_ENGINES = Object.freeze([
  "chat-resume",
  "session-titles",
  "checkpoint",
  "usage-cache-bridge",
  "artifact-display",
  "context-compaction",
  "tool-stream-display",
  "tool-kind",
  "model-display",
  "motion-preference",
  "friendly-error",
  "tuning-config",
  "perf-keys",
  "page-warmup",
  "night-mode",
  "motion-timing",
  "pinkie-icons",
  "laser-settings",
  "quiet-pacing",
  "platform-surface",
  "whiteboard",
  "message-actions",
  "deep-think",
  "side-by-side",
  "session-board",
  "run-status-describe",
  "model-family-folding",
  "process-card",
  "first-person",
  "biqi-notices",
] as const);

export type CleCoreUiEngineId = (typeof CLE_CORE_UI_ENGINES)[number];

export const CLE_CORE_UI_ENGINE_MAP = Object.freeze({
  "chat-resume": chatResume,
  "session-titles": sessionTitles,
  checkpoint,
  "usage-cache-bridge": usageCacheBridge,
  "artifact-display": artifactDisplay,
  "context-compaction": contextCompaction,
  "tool-stream-display": toolStreamDisplay,
  "tool-kind": toolKind,
  "model-display": modelDisplay,
  "motion-preference": motionPreference,
  "friendly-error": friendlyError,
  "tuning-config": tuningConfig,
  "perf-keys": perfKeys,
  "page-warmup": pageWarmup,
  "night-mode": nightMode,
  "motion-timing": motionTiming,
  "pinkie-icons": pinkieIcons,
  "laser-settings": laserSettings,
  "quiet-pacing": quietPacing,
  "platform-surface": platformSurface,
  whiteboard: chatWhiteboard,
  "message-actions": messageActions,
  "deep-think": deepThink,
  "side-by-side": sideBySide,
  "session-board": sessionBoard,
  "run-status-describe": runStatusDescribe,
  "model-family-folding": modelFamilyFolding,
  "process-card": processCard,
  "first-person": firstPerson,
  "biqi-notices": biqiNotices,
} as const);

export function hasCleCoreUiEngine(id: string): id is CleCoreUiEngineId {
  return (CLE_CORE_UI_ENGINES as readonly string[]).includes(id);
}

/**
 * Frozen synchronous snapshot of all migrated K6 pure engines plus the
 * capability manifest, suitable for direct assignment to `window.Pinkie.enginesSync`
 * so synchronous super-pinkie UI scripts can read engines at render time without
 * awaiting the legacy `window.Pinkie.engines` lazy Promise getter.
 */
export const PINKIE_ENGINES_SYNC = Object.freeze({
  chatResume,
  sessionTitles,
  checkpoint,
  usageCacheBridge,
  artifactDisplay,
  contextCompaction,
  toolStreamDisplay,
  toolKind,
  modelDisplay,
  firstPerson,
  biqiNotices,
  friendlyError,
  tuningConfig,
  perfKeys,
  pageWarmup,
  nightMode,
  motionTiming,
  pinkieIcons,
  laserSettings,
  motionPreference,
  quietPacing,
  platformSurface,
  whiteboard: chatWhiteboard,
  messageActions,
  deepThink,
  sideBySide,
  sessionBoard,
  runStatusDescribe,
  modelFamilyFolding,
  processCard,
  CLE_CORE_UI_ENGINES,
  CLE_CORE_UI_ENGINE_MAP,
  hasCleCoreUiEngine,
});

/**
 * Installs `target.Pinkie.enginesSync` with the frozen {@link PINKIE_ENGINES_SYNC}
 * snapshot, without disturbing any other existing `target.Pinkie` properties
 * (notably `runState` and the legacy `engines` lazy getter).
 *
 * Idempotent: returns `true` the first time `enginesSync` is installed, and
 * `false` on any subsequent call (including across repeated boots against the
 * same target) since `enginesSync` is already set.
 *
 * Adds no `window.__*` globals — the only surface touched is `target.Pinkie`.
 */
export function installPinkieEnginesSync(
  target: Record<string, unknown> = globalThis as Record<string, unknown>,
): boolean {
  const existingPinkie = target.Pinkie;
  const pinkie: Record<string, unknown> =
    existingPinkie !== null && typeof existingPinkie === "object"
      ? (existingPinkie as Record<string, unknown>)
      : {};
  if (pinkie !== existingPinkie) {
    target.Pinkie = pinkie;
  }
  if (Object.hasOwn(pinkie, "enginesSync")) {
    return false;
  }
  Object.defineProperty(pinkie, "enginesSync", {
    value: PINKIE_ENGINES_SYNC,
    writable: false,
    enumerable: true,
    configurable: false,
  });
  return true;
}
