// Live wiring for the sidebar management bridge: binds the sidebar panel's
// pin / archive / rename / delete / filter DOM events (bubbled through
// `<metre-app>`) to `SidebarManagementBridge`, which patches the gateway
// via `sessions.patch` / `sessions.delete`. Zero DOM globals: the event
// target and RPC client are injected so it is unit-testable.

import {
  SIDEBAR_DELETE_EVENT,
  SIDEBAR_FILTER_EVENT,
  SIDEBAR_RENAME_EVENT,
  SIDEBAR_TOGGLE_ARCHIVE_EVENT,
  SIDEBAR_TOGGLE_PIN_EVENT,
  type SidebarFilterEventDetail,
  type SidebarRenameEventDetail,
  type SidebarSessionEventDetail,
} from "../components/sidebar/metre-sidebar-panel.js";
import type { SidebarSessionMeta } from "../components/sidebar/index.js";
import type { SessionRow } from "../transport/rpc-types.js";
import type { SessionFilter } from "../state/session-tree-store.js";
import {
  SidebarManagementBridge,
  type SidebarActionResult,
  type SidebarRpcClient,
  type SidebarSessionRow,
} from "./sidebar-management-bridge.js";

export interface SidebarLiveWireTarget {
  addEventListener(type: string, listener: (event: Event) => void): void;
  removeEventListener(type: string, listener: (event: Event) => void): void;
}

export interface SidebarLiveWirePorts {
  readonly rpc: SidebarRpcClient;
  /** Called after every state change so the host can repaint. */
  readonly onChange: () => void;
  /** Called after a successful mutation so the host can re-read `sessions.list`. */
  readonly refreshSessions?: () => void | Promise<void>;
  /** Called when a deleted session was the selected one. */
  readonly onDeleted?: (key: string) => void;
  /** Called with the error text when a mutation fails. */
  readonly onError?: (message: string) => void;
}

export interface SidebarLiveWireHandle {
  readonly bridge: SidebarManagementBridge;
  syncSessions(rows: readonly SessionRow[]): void;
  setLocked(locked: boolean): void;
  getFilter(): SessionFilter;
  getMetaByKey(): ReadonlyMap<string, SidebarSessionMeta>;
  getPendingKeys(): ReadonlySet<string>;
  dispose(): void;
}

export function bindSidebarLiveWire(
  target: SidebarLiveWireTarget,
  ports: SidebarLiveWirePorts,
): SidebarLiveWireHandle {
  const bridge = new SidebarManagementBridge(ports.rpc);
  const unsubscribe = bridge.subscribe(() => ports.onChange());

  const finish = async (result: SidebarActionResult, deletedKey?: string): Promise<void> => {
    if (!result.ok) {
      if (result.error) {
        ports.onError?.(result.error);
      }
      return;
    }
    if (deletedKey) {
      ports.onDeleted?.(deletedKey);
    }
    try {
      await ports.refreshSessions?.();
    } catch {
      // a failed re-read keeps the bridge's already-applied local state
    }
  };

  const keyOf = (event: Event): string | null => {
    const detail = (event as CustomEvent<SidebarSessionEventDetail>).detail;
    return detail && typeof detail.key === "string" && detail.key.length > 0 ? detail.key : null;
  };

  const handlePin = (event: Event): void => {
    const key = keyOf(event);
    if (key) {
      void bridge.togglePin(key).then((result) => finish(result));
    }
  };
  const handleArchive = (event: Event): void => {
    const key = keyOf(event);
    if (key) {
      void bridge.toggleArchive(key).then((result) => finish(result));
    }
  };
  const handleRename = (event: Event): void => {
    const detail = (event as CustomEvent<SidebarRenameEventDetail>).detail;
    if (!detail || typeof detail.key !== "string" || typeof detail.label !== "string") {
      return;
    }
    void bridge.renameSession(detail.key, detail.label).then((result) => finish(result));
  };
  const handleDelete = (event: Event): void => {
    const key = keyOf(event);
    if (key) {
      void bridge.deleteSession(key, { archivedOnly: true }).then((result) => finish(result, key));
    }
  };
  const handleFilter = (event: Event): void => {
    const detail = (event as CustomEvent<SidebarFilterEventDetail>).detail;
    if (detail && typeof detail.filter === "string") {
      bridge.setFilter(detail.filter);
    }
  };

  target.addEventListener(SIDEBAR_TOGGLE_PIN_EVENT, handlePin);
  target.addEventListener(SIDEBAR_TOGGLE_ARCHIVE_EVENT, handleArchive);
  target.addEventListener(SIDEBAR_RENAME_EVENT, handleRename);
  target.addEventListener(SIDEBAR_DELETE_EVENT, handleDelete);
  target.addEventListener(SIDEBAR_FILTER_EVENT, handleFilter);

  return {
    bridge,
    syncSessions(rows) {
      bridge.syncSessions(rows as readonly SidebarSessionRow[]);
    },
    setLocked(locked) {
      bridge.setLocked(locked);
    },
    getFilter: () => bridge.getSnapshot().filter,
    getMetaByKey() {
      // The bridge's grouped snapshot already reflects every confirmed
      // pin/archive; rows hidden by the keyword filter are not rendered by
      // the panel either, so visible-row coverage is sufficient.
      const meta = new Map<string, SidebarSessionMeta>();
      for (const group of bridge.getSnapshot().groups) {
        if (group.id === "active") {
          continue;
        }
        for (const node of group.nodes) {
          meta.set(node.session.key, group.id === "pinned" ? { pinned: true } : { archived: true });
        }
      }
      return meta;
    },
    getPendingKeys: () => new Set(bridge.getSnapshot().pendingKeys),
    dispose() {
      target.removeEventListener(SIDEBAR_TOGGLE_PIN_EVENT, handlePin);
      target.removeEventListener(SIDEBAR_TOGGLE_ARCHIVE_EVENT, handleArchive);
      target.removeEventListener(SIDEBAR_RENAME_EVENT, handleRename);
      target.removeEventListener(SIDEBAR_DELETE_EVENT, handleDelete);
      target.removeEventListener(SIDEBAR_FILTER_EVENT, handleFilter);
      unsubscribe();
    },
  };
}
