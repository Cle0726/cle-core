import * as friendlyError from "../../lib/friendly-error.ts";
import * as laserSettings from "../../lib/laser-settings.ts";
import * as motionPreference from "../../lib/motion-preference.ts";
import * as motionTiming from "../../lib/motion-timing.ts";
import * as nightMode from "../../lib/night-mode.ts";
import * as pageWarmup from "../../lib/page-warmup.ts";
import * as perfKeys from "../../lib/perf-keys.ts";
import * as pinkieIcons from "../../lib/pinkie-icons.ts";
import * as platformSurface from "../../lib/platform-surface.ts";
import * as quietPacing from "../../lib/quiet-pacing.ts";
import * as richMath from "../../lib/rich-math/rich-math.ts";
/**
 * K6 unified Control UI pure-engine barrel and capability manifest.
 *
 * Exposes all migrated K6 pure engines (K6-1 through K6-19) under clean,
 * collision-free namespaces alongside a frozen capability manifest so Control UI
 * components and downstream shells can detect and consume native C.le. Core UI
 * logic without touching DOM globals or duplicating injection scripts.
 */
import * as sessionTitles from "../../lib/session-titles.ts";
import * as tokenFormat from "../../lib/token-format.ts";
import * as tuningConfig from "../../lib/tuning-config.ts";
import { installUsageCacheOwner } from "../usage/cache-owner.ts";
import { aggregateCacheMetrics, cacheMetrics, type CacheCountTotals } from "../usage/cache-rate.ts";
import * as artifactDisplay from "./artifact-display.ts";
import * as biqiNotices from "./biqi-notices.ts";
import * as chatResume from "./chat-resume.ts";
import * as chatWhiteboard from "./chat-whiteboard.ts";
import * as checkpoint from "./checkpoint-helpers.ts";
import * as contextCompaction from "./context-compaction.ts";
import * as deepThink from "./deep-think-helpers.ts";
import * as desktopAppsName from "./desktop-apps-name.ts";
import * as firstPerson from "./first-person.ts";
import * as imageViewer from "./image-viewer.ts";
import * as linkViewer from "./link-viewer.ts";
import * as messageActions from "./message-actions-helpers.ts";
import * as modelDisplay from "./model-display.ts";
import * as modelFamilyFolding from "./model-family-folding.ts";
import * as plan from "./plan-helpers.ts";
import * as processCard from "./process-card-helpers.ts";
import * as publicProgress from "./public-progress.ts";
import { installRunNotifyGlobals } from "./run-notify-global.ts";
import * as runStatusDescribe from "./run-status-describe.ts";
import * as selectionActions from "./selection-actions-helpers.ts";
import * as sessionBoard from "./session-board-data.ts";
import * as sideBySide from "./side-by-side-helpers.ts";
import * as streamFx from "./stream-fx.ts";
import * as toolImages from "./tool-images.ts";
import * as toolKind from "./tool-kind.ts";
import * as toolStreamDisplay from "./tool-stream-display.ts";
import { usageCacheBridge, registerUsageCacheMetrics } from "./usage-cache-bridge.ts";

// K6-15 run-notify: publish window.__pinkieRunNotify / __pinkieNotifyPermission before the
// deferred laolao-run-notify.js runs, so it yields at its own guard (run-notify-global.ts).
installRunNotifyGlobals();
// K6 laolao-usage-cache: the native cache-rate engine (cle-core#81) backs
// enginesSync.usageCache from startup, so it no longer needs the injection.
registerUsageCacheMetrics({
  cacheMetrics: (totals) => cacheMetrics((totals ?? {}) as CacheCountTotals),
  aggregateCacheMetrics: (models) =>
    aggregateCacheMetrics((models ?? []) as Array<{ totals?: CacheCountTotals }>),
});
// The usage-page cache panel yields to laolao-usage-cache.js when it is still loaded
// (decided at DOMContentLoaded; see cache-owner.ts).
installUsageCacheOwner();

export {
  chatResume,
  chatWhiteboard,
  sessionTitles,
  checkpoint,
  usageCacheBridge,
  registerUsageCacheMetrics,
  artifactDisplay,
  contextCompaction,
  toolStreamDisplay,
  tokenFormat,
  toolKind,
  toolImages,
  richMath,
  modelDisplay,
  desktopAppsName,
  firstPerson,
  imageViewer,
  biqiNotices,
  laserSettings,
  motionPreference,
  friendlyError,
  tuningConfig,
  perfKeys,
  motionTiming,
  pageWarmup,
  quietPacing,
  nightMode,
  messageActions,
  pinkieIcons,
  platformSurface,
  deepThink,
  linkViewer,
  sideBySide,
  sessionBoard,
  runStatusDescribe,
  selectionActions,
  modelFamilyFolding,
  processCard,
  publicProgress,
  streamFx,
  plan,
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
  "token-format",
  "tool-kind",
  "tool-images",
  "rich-math",
  "model-display",
  "laser-settings",
  "motion-preference",
  "friendly-error",
  "tuning-config",
  "perf-keys",
  "motion-timing",
  "page-warmup",
  "quiet-pacing",
  "night-mode",
  "message-actions",
  "pinkie-icons",
  "platform-surface",
  "deep-think",
  "link-viewer",
  "side-by-side",
  "session-board",
  "run-status-describe",
  "selection-actions",
  "model-family-folding",
  "process-card",
  "public-progress",
  "desktop-apps-name",
  "plan",
  "first-person",
  "image-viewer",
  "biqi-notices",
  "whiteboard",
  "stream-fx",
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
  "token-format": tokenFormat,
  "tool-kind": toolKind,
  "tool-images": toolImages,
  "rich-math": richMath,
  "model-display": modelDisplay,
  "laser-settings": laserSettings,
  "motion-preference": motionPreference,
  "friendly-error": friendlyError,
  "tuning-config": tuningConfig,
  "perf-keys": perfKeys,
  "motion-timing": motionTiming,
  "page-warmup": pageWarmup,
  "quiet-pacing": quietPacing,
  "night-mode": nightMode,
  "message-actions": messageActions,
  "pinkie-icons": pinkieIcons,
  "platform-surface": platformSurface,
  "deep-think": deepThink,
  "link-viewer": linkViewer,
  "side-by-side": sideBySide,
  "session-board": sessionBoard,
  "run-status-describe": runStatusDescribe,
  "selection-actions": selectionActions,
  "model-family-folding": modelFamilyFolding,
  "process-card": processCard,
  "public-progress": publicProgress,
  "desktop-apps-name": desktopAppsName,
  plan,
  "first-person": firstPerson,
  "image-viewer": imageViewer,
  "biqi-notices": biqiNotices,
  whiteboard: chatWhiteboard,
  "stream-fx": streamFx,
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
  tokenFormat,
  toolKind,
  toolImages,
  richMath,
  modelDisplay,
  desktopAppsName,
  firstPerson,
  imageViewer,
  biqiNotices,
  laserSettings,
  motionPreference,
  whiteboard: chatWhiteboard,
  friendlyError,
  tuningConfig,
  perfKeys,
  motionTiming,
  pageWarmup,
  quietPacing,
  nightMode,
  messageActions,
  pinkieIcons,
  deepThink,
  linkViewer,
  platformSurface,
  sideBySide,
  sessionBoard,
  runStatusDescribe,
  selectionActions,
  modelFamilyFolding,
  processCard,
  publicProgress,
  streamFx,
  plan,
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
