// Boot step 670: K6: study-game client, camp (desk view today) and HUD as window.__pinkieGame
// (replaces laolao-game-hud.js).
import { installGameHud } from "../pages/chat/game-hud-boot.ts";

export function install(): void {
  installGameHud();
}
