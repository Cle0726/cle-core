// Boot step 490: K6: Metre「允许的命令」card in the Pinkie settings popover (exec.approvals allowlist).
// Inert when the legacy injection already owns Pinkie.metreAllow.
import { installMetreAllow } from "../lib/metre-allow/metre-allow-boot.ts";

export function install(): void {
  installMetreAllow();
}
