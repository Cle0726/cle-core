import { installSideBySideReady } from "../pages/chat/side-by-side-ready.ts";

export function install(): void {
  installSideBySideReady(document, window);
}
