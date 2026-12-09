// Boot step 660: N10: native Study Desk host (replaces laolao-study-desk.js). Inert while the DOM still carries
// the legacy laolao-study-desk.js script tag. Passes syncNightMode so the day/night toggle
// re-applies the night attribute.
import { installStudyDesk } from "../lib/study-desk/study-desk-boot.ts";

export function install(): void {
  installStudyDesk();
}
