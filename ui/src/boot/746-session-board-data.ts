// Boot step 746: K6 live session-board data instance on window.Pinkie.sessionBoard
// (+ pinkie:session-board-ready); inert when a legacy injection owns it.
import { installSessionBoardData } from "../pages/chat/session-board-data-boot.ts";

export function install(): void {
  installSessionBoardData();
}
