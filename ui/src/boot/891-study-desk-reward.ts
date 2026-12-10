import { installStudyDeskReward } from "../lib/study-desk/reward-view.ts";
import { installStudyDesk } from "../lib/study-desk/study-desk-boot.ts";

export function install(): void {
  const desk = installStudyDesk();
  if (desk) {
    installStudyDeskReward(desk.controller);
  }
}
