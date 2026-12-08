// Boot step 090: K6: window.__pinkieCompactionGlyph.
import { installCompactionGlyph } from "../lib/compaction-glyph/compaction-glyph-boot.ts";

export function install(): void {
  installCompactionGlyph();
}
