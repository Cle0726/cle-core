// Boot step 680: K6: study-game loadout (equipped styles, emblems, demos) as window.__pinkieLoadout, replacing
// laolao-game-loadout.js; reads the live desk / game / FX names. Inert when the name is taken.
import { installGameLoadout } from "../pages/chat/game-loadout-boot.ts";

export function install(): void {
  installGameLoadout();
}
