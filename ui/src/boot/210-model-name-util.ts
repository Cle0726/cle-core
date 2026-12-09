// Boot step 210: K6-6: install the native window.Pinkie.modelNameUtil bridge
// (joinVersionDigits/normalizeLabel). Inert when the legacy injection
// already mounted its own modelNameUtil.
import { installModelNameUtil } from "../pages/chat/model-name-util-boot.ts";

export function install(): void {
  installModelNameUtil();
}
