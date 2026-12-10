// Boot step 475: K6: native learning stage + notebook entry points under window.Pinkie.learning.stage / .notes;
// inert while the legacy laolao-learning-stage.js owns __pinkieLearningNotes.
import { installLearningStage } from "../lib/learning-suite/learning-stage-boot.ts";

export function install(): void {
  installLearningStage();
}
