import { installThreadEvents } from "../lib/thread-events/thread-events-boot.ts";

export function install(): void {
  installThreadEvents();
}
