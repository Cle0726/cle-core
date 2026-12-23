/**
 * K6-15 progress: native runtime controller for the one-time public-progress
 * settings migration and the default assistant-name alias, built on the pure
 * rules in `public-progress.ts`.
 *
 * The alias is re-applied on every `prepare()` while the name is still one of
 * the defaults: the native identity load and every gateway snapshot write the
 * configured name back, and the injection re-checked on each poll. Once the
 * alias is set the name is no longer a default, so repeated calls are no-ops.
 *
 * Coexistence: the controller only writes when no foreign legacy marker is
 * present (existing compatibility markers or the executable v4 script tag).
 * It adds no DOM observer, no CSS and no `window.__*` globals of its own.
 */
import {
  isDefaultAssistantName,
  isPublicProgressSession,
  migratePublicProgressSettings,
  PUBLIC_PROGRESS_ASSISTANT_ALIAS,
  PUBLIC_PROGRESS_STORAGE_KEY,
  type ProgressSettings,
} from "./public-progress.ts";

export interface PublicProgressControllerOptions {
  getSessionKey: () => string;
  /** Actual host readiness, when available; a ready pane can have an empty key. */
  isReady?: () => boolean;
  getAssistantName: () => string;
  getSettings: () => ProgressSettings;
  applySettings: (next: ProgressSettings) => void;
  renameAssistant: (name: string) => void;
  requestUpdate?: () => void;
  storage?: Pick<Storage, "getItem" | "setItem"> | null;
  /** Override legacy-presence detection (tests / explicit cutover). */
  legacyActive?: () => boolean;
}

export interface PublicProgressController {
  /** Apply the migration + alias once for the current pane state. */
  prepare: () => void;
  dispose: () => void;
  isLegacyActive: () => boolean;
}

function defaultLegacyActive(): boolean {
  const scope = globalThis as Record<string, unknown>;
  if (Object.hasOwn(scope, "__pinkiePublicProgress")) {
    const value = scope["__pinkiePublicProgress"];
    if (value !== undefined && value !== null) {
      return true;
    }
  }
  const pinkie = scope["Pinkie"];
  if (pinkie && typeof pinkie === "object") {
    const value = (pinkie as Record<string, unknown>)["publicProgress"];
    if (value !== undefined && value !== null) {
      return true;
    }
  }
  return (
    typeof document !== "undefined" &&
    Array.from(document.querySelectorAll<HTMLScriptElement>("script[src]")).some((script) => {
      // The actual Product v4 injection has no global presence marker.
      // The parked application/x-pinkie-legacy tags must not suppress native boot.
      const executable = /^(?:|module|(?:application|text)\/(?:javascript|ecmascript))$/i.test(
        script.type.trim(),
      );
      if (!executable) {
        return false;
      }
      try {
        return new URL(script.src).pathname.endsWith("/laolao-progress.js");
      } catch {
        return false;
      }
    })
  );
}

function defaultStorage(): Pick<Storage, "getItem" | "setItem"> | null {
  try {
    return (
      (globalThis as { localStorage?: Pick<Storage, "getItem" | "setItem"> }).localStorage ?? null
    );
  } catch {
    return null;
  }
}

// A v4 migration is one pass over all ready panes, even when storage is
// blocked. A page-level latch prevents future prepares from resetting choices.
type MigrationCohort = {
  applied: boolean;
  applying: boolean;
  members: Set<() => (() => void) | null>;
};

function createCohort(): MigrationCohort {
  return { applied: false, applying: false, members: new Set() };
}

const cohorts = new WeakMap<object, MigrationCohort>();
const cohortWithoutStorage = createCohort();

function migrationCohort(storage: object | null): MigrationCohort {
  if (!storage) {
    return cohortWithoutStorage;
  }
  let cohort = cohorts.get(storage);
  if (!cohort) {
    cohort = createCohort();
    cohorts.set(storage, cohort);
  }
  return cohort;
}

/**
 * Creates a controller for one chat pane. The caller decides when
 * to call `prepare()` (e.g. from its existing connected/idle refresh path);
 * nothing is mounted here and no listeners are added.
 */
export function createPublicProgressController(
  options: PublicProgressControllerOptions,
): PublicProgressController {
  const storage = options.storage === undefined ? defaultStorage() : options.storage;
  const legacyActive = options.legacyActive ?? defaultLegacyActive;
  const cohort = migrationCohort(storage);
  let disposed = false;

  // The native host can prepare before its state exists. Don't migrate
  // fallback settings, but permit an empty session key if actual state is ready.
  const readyKey = (): string | null => {
    if (disposed || legacyActive()) {
      return null;
    }
    const key = options.getSessionKey();
    return (options.isReady ? options.isReady() : Boolean(key)) ? key : null;
  };
  const alias = (sessionKey: string) => {
    if (isPublicProgressSession(sessionKey) && isDefaultAssistantName(options.getAssistantName())) {
      options.renameAssistant(PUBLIC_PROGRESS_ASSISTANT_ALIAS);
      options.requestUpdate?.();
    }
  };

  const member = () => {
    const sessionKey = readyKey();
    if (sessionKey === null) {
      return null;
    }
    // Snapshot each pane before any settings write triggers its update hooks.
    const migration = migratePublicProgressSettings(options.getSettings(), null);
    return () => {
      if (readyKey() !== sessionKey) {
        return;
      }
      alias(sessionKey);
      options.applySettings(migration.settings);
    };
  };
  cohort.members.add(member);

  const prepare = () => {
    const sessionKey = readyKey();
    if (sessionKey === null) {
      return;
    }
    alias(sessionKey);
    if (cohort.applied || cohort.applying) {
      return;
    }
    try {
      if (storage?.getItem(PUBLIC_PROGRESS_STORAGE_KEY) === "1") {
        return;
      }
    } catch {
      // Match the injection: unavailable storage must not block migration.
    }
    // The legacy script evaluates its migration guard once, before looping
    // through the panes. Likewise, do not let the first pane's persisted
    // flag prevent another already-ready split pane from receiving v4.
    cohort.applying = true;
    try {
      const ready = Array.from(cohort.members, (getMigration) => getMigration()).filter(
        (migrate) => migrate !== null,
      );
      for (const migrate of ready) {
        migrate();
      }
      if (ready.length > 0) {
        cohort.applied = true;
        try {
          storage?.setItem(PUBLIC_PROGRESS_STORAGE_KEY, "1");
        } catch {
          // Storage may be unavailable; the migration remains latched in memory.
        }
      }
    } finally {
      cohort.applying = false;
    }
  };

  return {
    prepare,
    dispose: () => {
      disposed = true;
      cohort.members.delete(member);
    },
    isLegacyActive: legacyActive,
  };
}
