// Boot step 725: K6: native composer dock; inert with the legacy injection.
import { installComposerDock } from "../lib/composer-extensions/composer-dock-boot.ts";

export function install(): void {
  installComposerDock();
}
