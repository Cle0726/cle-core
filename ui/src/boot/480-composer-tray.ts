// Boot step 480: K6: composer 「工具箱」 tray (laolao-composer-tray.js); no window global,
// inert while the legacy injection owns window.__pinkieComposerTray.
import { installComposerTray } from "../lib/composer-extensions/composer-tray-boot.ts";

export function install(): void {
  installComposerTray();
}
