// Boot step 330: K6-15: show Pinkie's first-person "我" as "碧琪" in the chat window (text nodes only).
// Inert when the legacy injection owns window.__pinkieFirstPerson.
import { installFirstPerson } from "../pages/chat/first-person-boot.ts";

export function install(): void {
  installFirstPerson();
}
