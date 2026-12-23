// Boot step 530: native update card and silent checks. An executable Product
// dialog keeps its existing bridge and binds whichever background owner is active.
import {
  hasLegacyUpdateDialog,
  installUpdateBackground,
} from "../pages/config/update-background-boot.ts";
import {
  installUpdateDialog,
  type UpdateDialogTarget,
} from "../pages/config/update-dialog-boot.ts";

let installed = false;

export function install(): void {
  const target = globalThis as unknown as UpdateDialogTarget;
  const doc = target.document;
  if (!doc || installed) {
    return;
  }
  installed = true;
  const dialog = hasLegacyUpdateDialog(doc) ? null : installUpdateDialog(target);
  installUpdateBackground(target, dialog);
}
