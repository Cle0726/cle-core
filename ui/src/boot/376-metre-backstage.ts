// Boot step 376: N13: degraded read-only Metre backstage band (gateway / unsynced run); inert when the
// legacy laolao-metre-backstage.js injection is loaded. Publishes only the established compatibility API.
import { installMetreBackstage } from "../lib/metre-backstage-boot.ts";

export function install(): void {
  installMetreBackstage();
}
