// Boot step 430: K6: native Metre favourite models bridge (window.Pinkie.metre.fav); inert when legacy injection owns it.
import { installMetreFav } from "../lib/metre-fav/metre-fav-boot.ts";

export function install(): void {
  installMetreFav();
}
