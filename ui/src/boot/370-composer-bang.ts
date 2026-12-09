// Boot step 370: K6: native ! command bar (window.Pinkie.composerBang + settings switch card); decides at
// DOMContentLoaded and stays inert when the legacy laolao-composer-bang.js injection is loaded.
import { installComposerBang } from "../pages/chat/composer-bang-boot.ts";

export function install(): void {
  installComposerBang();
}
