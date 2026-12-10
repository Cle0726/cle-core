// Boot step 728: K6: splash title letter-split + mode-handoff restore; inert with the legacy script.
import { installHandoffBootstrap } from "../lib/splash-recap/handoff-bootstrap-boot.ts";

export function install(): void {
  installHandoffBootstrap();
}
