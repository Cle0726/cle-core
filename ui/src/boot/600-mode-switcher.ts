// Boot step 600: K6: native mode switcher (catalog, dock, menu, transition).
import { installModeSwitcher } from "../lib/mode-switch/mode-switcher-boot.ts";

export function install(): void {
  installModeSwitcher();
}
