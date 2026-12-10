import { installImmersion } from "../lib/immersion-boot.ts";
import { installNativeRpc } from "../lib/native-rpc-boot.ts";

export function install(): void {
  installNativeRpc();
  installImmersion();
}
