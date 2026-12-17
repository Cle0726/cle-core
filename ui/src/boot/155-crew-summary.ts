// Boot step 155: K6-26: publish the typed crew sub-session summary helper on window.Pinkie.crewSummary.
import { installCrewSummaryBoot } from "../pages/chat/crew-summary-boot.ts";

export function install(): void {
  installCrewSummaryBoot();
}
