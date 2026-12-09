// Boot step 500: K6: Metre engine-drawer「Ship」bar (提交… / 开 PR…) under Pinkie.metre.ship, found via the
// shared Pinkie.domWatch; inert when the legacy laolao-metre-ship injection already owns it.
import { installMetreShip } from "../lib/metre-ship/metre-ship-boot.ts";

export function install(): void {
  installMetreShip();
}
