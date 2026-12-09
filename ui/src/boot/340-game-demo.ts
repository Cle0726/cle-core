// Boot step 340: K6: ?game-demo FX showcase (replaces laolao-game-demo.js); inert without the parameter.
import { installGameDemo } from "../pages/chat/game-demo-boot.ts";

export function install(): void {
  installGameDemo();
}
