// Boot step 747: K6 Metre in-conversation find bar (window.Pinkie.metreFind);
// inert when a legacy injection already owns it.
import { installMetreFind } from "../lib/metre-find/metre-find-boot.ts";

export function install(): void {
  installMetreFind();
}
