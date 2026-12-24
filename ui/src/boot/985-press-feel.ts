// Boot step 985: 按键手感（按下缩放回弹；发送、同意点一下粉色指针），与手机端一致。
import { installPressFeel } from "../lib/press-feel/press-feel.ts";

export function install(): void {
  installPressFeel(document);
}
