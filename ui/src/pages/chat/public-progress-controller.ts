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
 * present (`window.__pinkiePublicProgress` or `window.Pinkie.publicProgress`).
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
    return value !== undefined && value !== null;
  }
  const pinkie = scope["Pinkie"];
  if (pinkie && typeof pinkie === "object") {
    const value = (pinkie as Record<string, unknown>)["publicProgress"];
    return value !== undefined && value !== null;
  }
  return false;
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

/**
 * Creates a stateless controller for one chat pane. The caller decides when
 * to call `prepare()` (e.g. from its existing connected/idle refresh path);
 * nothing is mounted here and no listeners are added.
 */
export function createPublicProgressController(
  options: PublicProgressControllerOptions,
): PublicProgressController {
  const storage = options.storage === undefined ? defaultStorage() : options.storage;
  const legacyActive = options.legacyActive ?? defaultLegacyActive;
  let disposed = false;

  const prepare = () => {
    if (disposed || legacyActive()) {
      return;
    }
    const stored = storage?.getItem(PUBLIC_PROGRESS_STORAGE_KEY) ?? null;
    const migration = migratePublicProgressSettings(options.getSettings(), stored);
    if (migration.migrated) {
      options.applySettings(migration.settings);
      if (migration.shouldPersist) {
        try {
          storage?.setItem(PUBLIC_PROGRESS_STORAGE_KEY, "1");
        } catch {
          // Storage may be unavailable; settings still applied in memory.
        }
      }
    }
    if (
      isPublicProgressSession(options.getSessionKey()) &&
      isDefaultAssistantName(options.getAssistantName())
    ) {
      options.renameAssistant(PUBLIC_PROGRESS_ASSISTANT_ALIAS);
      options.requestUpdate?.();
    }
  };

  return {
    prepare,
    dispose: () => {
      disposed = true;
    },
    isLegacyActive: legacyActive,
  };
}
