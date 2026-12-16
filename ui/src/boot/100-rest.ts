// Boot step 100: K6-18: 打盹和自动减负 on window.__pinkieRest (inert when a legacy injection owns it).
import { installRest } from "../lib/rest-boot.ts";

export function install(): void {
  installRest();
}
