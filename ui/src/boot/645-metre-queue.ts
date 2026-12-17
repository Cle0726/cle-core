// Boot step 645: K6: Metre "待发送" queued-message strip (laolao-metre-queue.js);
// decides at DOMContentLoaded and stays inert when the legacy injection owns window.PinkieMetreQueue.
import { installMetreQueue } from "../lib/metre-queue/metre-queue-boot.ts";

export function install(): void {
  installMetreQueue();
}
