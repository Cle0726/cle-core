// Boot step 230: K6: Metre engine menu's 「改用本机网关 / 改回我自己的账号」 row (pk-eng-upstream event) plus the
// window.Pinkie.metreEngineUpstream.modelLabel bridge laolao-metre-engine.js still reads; decides
// at DOMContentLoaded and stays inert when laolao-metre-engine-upstream.js is loaded.
import { installMetreEngineUpstream } from "../lib/metre-engine-upstream/metre-engine-upstream-boot.ts";

export function install(): void {
  installMetreEngineUpstream();
}
