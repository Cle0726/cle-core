// Boot step 690: K6 classic shell — footer rows and shell chrome on window.Pinkie.classicShell.
// Inert when a legacy injection (`laolao-classic-shell.js`) already owns the shell.
import { installClassicShell } from "../lib/classic-shell/classic-shell-boot.ts";

export function install(): void {
  installClassicShell();
}
