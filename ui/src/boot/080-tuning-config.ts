// Boot step 080: K6-17: native 进阶调节 store on window.PinkieTuning (inert when a legacy injection owns it).
import { installPinkieTuning } from "../lib/tuning-config-boot.ts";

export function install(): void {
  installPinkieTuning();
}
