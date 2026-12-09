// Boot step 460: K6: study-game shop / gacha / wardrobe / codex views as window.__pinkieGameShop, replacing
// laolao-game-shop.js; registers with the live study desk once it appears.
import { installGameShop } from "../pages/chat/game-shop-boot.ts";

export function install(): void {
  installGameShop();
}
