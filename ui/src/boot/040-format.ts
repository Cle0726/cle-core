// Boot step 040: format helpers.
import { installTokenFormat } from "../lib/token-format-boot.ts";

export function install(): void {
  installTokenFormat();
}
