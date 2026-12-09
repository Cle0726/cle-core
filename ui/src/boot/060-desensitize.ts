// Boot step 060: K6: unrestricted-mode desensitize composer helper (window.__pinkieDesensitizeMini; inert when legacy owns it).
import { installDesensitize } from "../lib/desensitize/desensitize-boot.ts";

export function install(): void {
  installDesensitize();
}
