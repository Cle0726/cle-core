// Boot step 986: 跟着活走的 Pinkie，做完时点一下（其余状态在 styles/boot/991-mascot.css）。
import { installMascot } from "../lib/mascot/mascot.ts";

export function install(): void {
  installMascot(document);
}
