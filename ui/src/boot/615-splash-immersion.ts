// Boot step 615: K6: publish splash-recap immersion helpers and controller factory on window.Pinkie.splashImmersion.
import { installSplashImmersionBoot } from "../lib/splash-recap/immersion-boot.ts";

export function install(): void {
  installSplashImmersionBoot();
}
