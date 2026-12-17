/**
 * K6-15 selection-actions: app-level native registry installer.
 *
 * Mirrors `installPinkieEnginesSync`'s non-destructive namespace pattern:
 * installs `target.Pinkie.selectionActions` at boot so legacy injection
 * modules can keep calling `register(id, action)` (and listening for the
 * one-shot `pinkie:selection-ready` event) without any `window.__*` global.
 * A foreign registry (including the legacy injection's own bridge) is never
 * overwritten.
 */
import {
  createSelectionActionsController,
  type SelectionActionsController,
} from "./selection-actions-controller.ts";

// The legacy injection's registry name (read only here; see selection-actions-toolbar.ts).
const LEGACY_BRIDGE = "__pinkieSelectionActions";

export type SelectionActionsBootOptions = {
  /** Override the legacy-presence check (tests / explicit cutover). */
  legacyActive?: () => boolean;
  /** Override event dispatch (tests). Defaults to `target.dispatchEvent`. */
  dispatch?: (event: Event) => void;
};

/**
 * Installs the native registry on `target.Pinkie.selectionActions`. Returns
 * the controller, or null when a foreign `selectionActions` value is already
 * present (the legacy injection owns that contract).
 */
export function installSelectionActions(
  target: Record<string, unknown> = globalThis as Record<string, unknown>,
  options: SelectionActionsBootOptions = {},
): SelectionActionsController | null {
  const existingPinkie = target.Pinkie;
  if (
    existingPinkie !== null &&
    existingPinkie !== undefined &&
    typeof existingPinkie !== "object"
  ) {
    return null;
  }
  const pinkie: Record<string, unknown> =
    existingPinkie !== null && existingPinkie !== undefined
      ? (existingPinkie as Record<string, unknown>)
      : {};
  if (Object.hasOwn(pinkie, "selectionActions")) {
    return null;
  }
  if (pinkie !== existingPinkie) {
    target.Pinkie = pinkie;
  }
  const dispatch =
    options.dispatch ??
    (typeof target.dispatchEvent === "function"
      ? (event: Event) => (target.dispatchEvent as (event: Event) => void)(event)
      : undefined);
  // Decide legacy ownership once, at install: the native toolbar later
  // publishes the same `__pinkieSelectionActions` name as its compat bridge,
  // which a live check would mistake for the legacy injection.
  const legacyValue = target[LEGACY_BRIDGE];
  const legacyAtInstall =
    Object.hasOwn(target, LEGACY_BRIDGE) && legacyValue !== undefined && legacyValue !== null;
  const controller = createSelectionActionsController({
    legacyActive: options.legacyActive ?? (() => legacyAtInstall),
    onReady: dispatch ? (event) => dispatch(event) : undefined,
  });
  Object.defineProperty(pinkie, "selectionActions", {
    value: controller,
    writable: false,
    enumerable: true,
    configurable: false,
  });
  return controller;
}
