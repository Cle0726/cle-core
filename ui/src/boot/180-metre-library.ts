// Boot step 180: K6: Metre library viewer.
import { installMetreLibrary } from "../lib/metre-library/metre-library-boot.ts";

export function install(): void {
  installMetreLibrary();
}
