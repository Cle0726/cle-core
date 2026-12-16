// Boot step 650: K6: Chinese UI phrase localization & failure-card projection (window.Pinkie.phrases);
// inert when legacy laolao-phrases.js already owns it.
import { installPhrases } from "../pages/chat/phrases-boot.ts";

export function install(): void {
  installPhrases();
}
