// Boot step 160: K6: shared compaction knot renderer (window.__pinkieCompactionGlyph); inert with the legacy injection.
import { installCompactionGlyph } from "../lib/compaction-glyph/compaction-glyph-boot.ts";

export function install(): void {
  installCompactionGlyph();
}
