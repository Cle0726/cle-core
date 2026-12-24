// Boot step 010: K6-17: synchronize html[data-pinkie-night] at module boot.
// Parser-time first paint is owned by index.html's inline head initializer.
// Inert when a legacy injection already installed window.__pinkieNight.
import { readSavedAppearanceMode } from "../app/settings.ts";
import { installNightMode } from "../lib/night-mode-boot.ts";
import { installMetreSkinStyles } from "../lib/skin/skin-metre-style-boot.ts";

export function install(): void {
  installMetreSkinStyles();
  installNightMode(undefined, readSavedAppearanceMode);
}
