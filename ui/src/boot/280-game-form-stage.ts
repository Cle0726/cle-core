// Boot step 280: K6: study-game form stage (WebGL form backdrop / avatar / camp) as window.__pinkieFormStage,
// replacing laolao-game-form-stage.js; reads __pinkieGame / __pinkieBuddyRig live.
import { installGameFormStage } from "../pages/chat/game-form-stage-boot.ts";

export function install(): void {
  installGameFormStage();
}
