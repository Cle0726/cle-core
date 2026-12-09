import {
  createMetreWorktree,
  publishMetreWorktreeBridge,
} from "../lib/metre-worktree/metre-worktree.ts";
import { registerSidebarWorktree } from "../lib/metre-worktree/sidebar-port.ts";

export function install(): void {
  registerSidebarWorktree((getClient) => {
    const api = createMetreWorktree({
      doc: document,
      win: window,
      isMetre: () => document.documentElement.dataset.laolaoMode === "metre",
      gwRequest: (method, params) =>
        getClient()?.request(method, params) ?? Promise.reject(new Error("gateway not connected")),
    });
    // Both the native rows and the legacy Metre list can render before the gateway connects.
    // Do not cache a failed request for the TTL; the next connected render supplies the tags.
    const mark: typeof api.mark = (root) => {
      if (getClient()) {
        api.mark(root);
      }
    };
    api.attach();
    const unpublish = publishMetreWorktreeBridge(window as unknown as Record<string, unknown>, {
      mark,
      index: api.index,
      label: api.label,
    });
    return {
      mark,
      invalidate: api.invalidate,
      dispose() {
        unpublish?.();
        api.detach();
      },
    };
  });
}
