// Boot step 105: 轻量模式 on window.Pinkie.lite. After the motion switch (020), before 进阶调节 (110).
import { installLiteMode } from "../lib/lite-mode.ts";

export function install(): void {
  installLiteMode();
}
