// Boot step 742: K6 model provider setup — settings card & guide
// (window.__pinkieModelSetup); inert when a legacy injection owns it.
import { installModelSetup } from "../pages/config/model-setup-boot.ts";

export function install(): void {
  installModelSetup();
}
