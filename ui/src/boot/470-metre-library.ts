// Boot step 470: K6: Metre library viewer 「在工作台打开」 strip + read-only preview (window.Pinkie.metreLibrary);
// inert with the legacy injection.
import { installMetreLibrary } from "../lib/metre-library/metre-library-boot.ts";

export function install(): void {
  installMetreLibrary();
}
