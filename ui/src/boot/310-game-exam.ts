// Boot step 310: K6: study-game exam hall (study-desk view gameexam) as window.__pinkieGameExam, replacing
// laolao-game-exam.js; registers with the live study desk once it appears.
import { installGameExam } from "../pages/chat/game-exam-boot.ts";

export function install(): void {
  installGameExam();
}
