import { installLearningReminder } from "../lib/learning-suite/learning-reminder-boot.ts";

export function install(): void {
  installLearningReminder(undefined, { requireDeskPreview: true });
}
