/**
 * K6-15 progress: pure rules migrated from super-pinkie
 * `ui/injections/laolao-progress.js` (37 lines).
 *
 * The injection does four things on each chat pane:
 *   1. one-time settings migration (hide native reasoning, keep public
 *      commentary/tools) guarded by a localStorage flag;
 *   2. an assistant-name UI alias for the five default agent families;
 *   3. adds a `pinkie-public-progress` marker class to the pane;
 *   4. schedules work via rAF + a low-frequency poll (no DOM observer).
 *
 * Only (1)-(3) are pure, so they live here. DOM class application and the
 * poll loop stay with the injection until the visual cutover; native code can
 * consume these rules via `window.Pinkie.enginesSync.publicProgress`.
 *
 * No DOM reads/writes, no CSS, no window globals.
 */

/** Injection's one-time migration flag; v3 keeps public commentary/tools. */
export const PUBLIC_PROGRESS_STORAGE_KEY = "laolao:public-progress:v3";

export type ProgressSettings = {
  chatShowThinking: boolean;
  chatShowToolCalls: boolean;
  chatPersistCommentary?: boolean;
};

export type ProgressMigration = {
  settings: ProgressSettings;
  migrated: boolean;
  shouldPersist: boolean;
};

/**
 * Produces the v3 settings overlay without mutating the input. Returns
 * `shouldPersist: false` when the storage flag is already set (or when there
 * is nothing to change), matching the injection's `migrated` guard.
 */
export function migratePublicProgressSettings(
  current: ProgressSettings,
  storedFlag: string | null,
): ProgressMigration {
  if (storedFlag === "1") {
    return { settings: current, migrated: false, shouldPersist: false };
  }
  const next: ProgressSettings = {
    ...current,
    chatShowThinking: false,
    chatShowToolCalls: true,
    chatPersistCommentary: true,
  };
  const changed =
    next.chatShowThinking !== current.chatShowThinking ||
    next.chatShowToolCalls !== current.chatShowToolCalls ||
    next.chatPersistCommentary !== current.chatPersistCommentary;
  return {
    settings: next,
    migrated: changed,
    shouldPersist: changed,
  };
}

const PUBLIC_PROGRESS_SESSION = /^agent:(main|project|thinking|learning|unrestricted):.+/;

/** Matches the five Pinkie agent families with a non-empty session suffix. */
export function isPublicProgressSession(sessionKey: string): boolean {
  return PUBLIC_PROGRESS_SESSION.test(sessionKey);
}

const DEFAULT_ASSISTANT_NAMES = new Set([
  "assistant",
  "助手",
  "main",
  "project",
  "thinking",
  "learning",
  "unrestricted",
]);

/** True when the assistant name is still one of the injection's defaults. */
export function isDefaultAssistantName(name: string): boolean {
  return DEFAULT_ASSISTANT_NAMES.has(name.trim().toLowerCase());
}

/** The display alias the injection applies, never written to identity files. */
export const PUBLIC_PROGRESS_ASSISTANT_ALIAS = "碧琪";
