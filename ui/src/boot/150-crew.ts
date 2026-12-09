// Boot step 150: K6: crew strip bridge window.PinkieCrew (inert when a legacy injection owns it).
import { installPinkieCrew } from "../lib/crew/crew-boot.ts";

export function install(): void {
  installPinkieCrew();
}
