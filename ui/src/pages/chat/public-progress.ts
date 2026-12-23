/**
 * K6-15 progress: pure rules migrated from super-pinkie
 * `ui/injections/laolao-progress.js` (37 lines).
 *
 * The injection does four things on each chat pane:
 *   1. one-time settings migration (default thinking on, keep public
 *      commentary/tools) guarded by a localStorage flag;
 *   2. an assistant-name UI alias for the five default agent families;
 *   3. adds a `pinkie-public-progress` marker class to the pane;
 *   4. schedules work via rAF + a low-frequency poll (no DOM observer).
 *
 * Only (1)-(2) are pure, so they live here. The native chat pane owns class
 * application and schedules its controller from the existing lifecycle.
 *
 * No DOM reads/writes, no CSS, no window globals.
 */

/** Injection's one-time migration flag; v4 defaults thinking on and keeps public commentary/tools. */
export const PUBLIC_PROGRESS_STORAGE_KEY = "laolao:public-progress:v4";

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
 * Produces the v4 settings overlay without mutating the input. Returns
 * `shouldPersist: false` only when the flag is set; otherwise even matching
 * settings are recorded once, as in the v4 injection.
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
    chatShowThinking: true,
    chatShowToolCalls: true,
    chatPersistCommentary: true,
  };
  return {
    settings: next,
    migrated: true,
    shouldPersist: true,
  };
}

const PUBLIC_PROGRESS_SESSION = /^agent:(main|project|thinking|learning|unrestricted):/;

/** Matches the five Pinkie agent families by their prefix. */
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
  return DEFAULT_ASSISTANT_NAMES.has(name.toLowerCase());
}

/** The display alias the injection applies, never written to identity files. */
export const PUBLIC_PROGRESS_ASSISTANT_ALIAS = "碧琪";
