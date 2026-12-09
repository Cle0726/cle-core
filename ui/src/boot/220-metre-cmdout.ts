// Boot step 220: K6: Metre command header (.pk-mcmd: $ 命令 · 退出码 · 复制命令 / 复制输出) on window.Pinkie.metreCmdout;
// after installDomWatch (it registers one Pinkie.domWatch.watch). Inert when laolao-metre-cmdout.js owns it.
import { installMetreCmdout } from "../lib/metre-cmdout/metre-cmdout-boot.ts";

export function install(): void {
  installMetreCmdout();
}
