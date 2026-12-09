// Boot step 260: K6-15: install the native selection-action registry under window.Pinkie.
// It stays inert while the legacy injection owns window.__pinkieSelectionActions.
// K6: native selection toolbar + window.__pinkieSelectionActions compat bridge for the
// registrants; inert when the legacy laolao-selection-actions.js injection is loaded.
import { installSelectionActions } from "../pages/chat/selection-actions-boot.ts";
import { installSelectionToolbar } from "../pages/chat/selection-actions-toolbar.ts";

export function install(): void {
  installSelectionToolbar(installSelectionActions());
}
