// Boot step 450: K6: Metre citation badges / sources row / hover card (window.Pinkie.metreCite);
// inert when the legacy laolao-metre-cite.js injection already owns it.
import { installMetreCite } from "../lib/metre-cite/metre-cite-boot.ts";

export function install(): void {
  installMetreCite();
}
