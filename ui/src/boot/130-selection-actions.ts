// Boot step 130: K6-15: selection-action registry.
import { installSelectionActions } from "../pages/chat/selection-actions-boot.ts";

export function install(): void {
  installSelectionActions();
}
