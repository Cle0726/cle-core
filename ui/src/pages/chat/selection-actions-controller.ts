/**
 * K6-15 selection-actions: native registry that mirrors the injection's
 * cross-module reading contract (`register(id, action)` and the one-shot
 * `pinkie:selection-ready` event).
 *
 * Coexistence: while the legacy `window.__pinkieSelectionActions` bridge is
 * present, registration is a no-op so the legacy injection keeps ownership.
 * No DOM toolbar, no observer, no `window.__*` globals are installed here;
 * pure filtering/placement rules live in `selection-actions-helpers.ts`.
 */
import type { ActionRegistration } from "./selection-actions-helpers.ts";

export interface SelectionActionsControllerOptions {
  /** Called once, after the first registration, with a selection-ready event. */
  onReady?: (event: Event) => void;
  /** Override legacy-presence detection (tests / explicit cutover). */
  legacyActive?: () => boolean;
}

export interface SelectionActionsController {
  register: (id: string, action: ActionRegistration) => void;
  unregister: (id: string) => boolean;
  getActions: () => ActionRegistration[];
  isLegacyActive: () => boolean;
  dispose: () => void;
}

function defaultLegacyActive(): boolean {
  const scope = globalThis as Record<string, unknown>;
  const value = scope["__pinkieSelectionActions"];
  return value !== undefined && value !== null;
}

/**
 * Creates a per-app registry. `register` is compatible with the injection's
 * `window.__pinkieSelectionActions.register(id, action)` signature so other
 * modules (companion / learning-stage / study-desk-vocab) can migrate without
 * changing their call sites.
 */
export function createSelectionActionsController(
  options: SelectionActionsControllerOptions = {},
): SelectionActionsController {
  const legacyActive = options.legacyActive ?? defaultLegacyActive;
  const actions = new Map<string, ActionRegistration>();
  let disposed = false;
  let readyEmitted = false;

  const register = (id: string, action: ActionRegistration): void => {
    if (disposed || legacyActive()) {
      return;
    }
    actions.set(id, action);
    if (!readyEmitted) {
      readyEmitted = true;
      options.onReady?.(new Event("pinkie:selection-ready"));
    }
  };

  return {
    register,
    unregister: (id) => actions.delete(id),
    getActions: () => [...actions.values()],
    isLegacyActive: legacyActive,
    dispose: () => {
      disposed = true;
      actions.clear();
    },
  };
}
