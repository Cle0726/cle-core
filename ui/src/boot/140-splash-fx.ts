// Boot step 140: K6: cold-start splash FX bridge on window.PinkieSplashFx (inert when a legacy injection owns it).
import { installSplashFx } from "../lib/splash-recap/splash-fx-boot.ts";

export function install(): void {
  installSplashFx();
}
