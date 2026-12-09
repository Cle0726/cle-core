// Boot step 727: K6: native Web GPT collaboration; inert with the legacy injection.
import { installWebGptCollab } from "../lib/composer-extensions/web-gpt-collab-boot.ts";

export function install(): void {
  installWebGptCollab();
}
