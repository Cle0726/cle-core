// Boot step 390: K6: Metre 对话/技能 settings cards, send-key Enter intercept and pending auto-scroll. Raises
// window.__pinkieMetrePrefsNative first; the legacy laolao-metre-prefs.js returns when it sees it.
import { installMetrePrefs } from "../lib/metre-prefs/metre-prefs-boot.ts";

export function install(): void {
  installMetrePrefs();
}
