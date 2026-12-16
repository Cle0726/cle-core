// Boot step 170: K6: 「C.le.」 signature geometry on window.CleSignature / window.Pinkie.cleSignature.
// Inert when the legacy laolao-cle-signature.js injection already owns window.CleSignature.
import { installCleSignature } from "../lib/cle-signature/cle-signature-boot.ts";

export function install(): void {
  installCleSignature();
}
