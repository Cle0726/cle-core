// Boot step 659: K6: C.le. 过程卡签名小标与状态行（window.__cleStage；样式 styles/boot/659-cle-stage.css）。
// Inert when the legacy laolao-cle-stage.js injection already owns window.__laolaoCleStage.
import { installCleStage } from "../lib/cle-signature/cle-stage-boot.ts";

export function install(): void {
  installCleStage();
}
