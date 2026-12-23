// Boot after dom-watch. Native chat bubbles render their own cursor; this only
// supplies the fallback for streaming bubbles that do not have a native cursor.
import { installStreamFx } from "../pages/chat/stream-fx.ts";

export function install(): void {
  installStreamFx();
}
