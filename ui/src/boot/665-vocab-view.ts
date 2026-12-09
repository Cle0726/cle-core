// Boot step 665: N15: native vocab view on the N10 Study Desk host (replaces laolao-study-desk vocab).
// installStudyDesk() returns the live boot that 660 already created (one per target), so this
// registers on the same controller; null (legacy host present) => inert.
import { registerVocabView } from "../lib/study-desk-views/vocab-wire.ts";
import { installStudyDesk } from "../lib/study-desk/study-desk-boot.ts";

export function install(): void {
  const studyDesk = installStudyDesk();
  if (studyDesk) {
    registerVocabView(studyDesk.controller);
  }
}
