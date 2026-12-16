// Boot step 758: K6 session tools — temp sessions, export, outline, long paste, @ mentions,
// style / web chips, sources (window.PinkieSessionTools); laolao-session-tools.js steps aside
// once this owns the name.
import { installSessionTools } from "../pages/chat/session-tools-boot.ts";

export function install(): void {
  installSessionTools();
}
