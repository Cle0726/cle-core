// Boot step 160: K6: native ! command bar.
import { installComposerBang } from "../pages/chat/composer-bang-boot.ts";

export function install(): void {
  installComposerBang();
}
