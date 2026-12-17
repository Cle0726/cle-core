// Boot step 726: K6: native Metre workspace filters; inert with the legacy injection.
import { installMetreWorkspace } from "../lib/metre-workspace/metre-workspace-boot.ts";

export function install(): void {
  installMetreWorkspace();
}
