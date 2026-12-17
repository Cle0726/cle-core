// Boot step 485: K6: composer ArrowUp/ArrowDown history redraw (laolao-composer-history.js).
// No window global; waits for DOMContentLoaded and mounts idempotently per document.
import { installComposerHistory } from "../lib/composer-extensions/composer-history-boot.ts";

export function install(): void {
  installComposerHistory();
}
