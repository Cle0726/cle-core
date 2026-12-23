// K8-3 lane W8: wires the already-merged diff/workbench bridge
// (`diff-workbench-bridge.ts`) into the live shell. This file owns the one
// piece of DOM-adjacent glue the bridge itself deliberately stays free of:
// listening for `workbench-tab-select` / `workbench-tab-close` DOM events on
// a host target, projecting the bridge's snapshot onto the four
// `MetreAppModel` fields `metre-app.ts` renders, and forwarding gateway
// thread/terminal events into the bridge. No diff/tab logic lives here --
// that stays in `diff-workbench-bridge.ts`; this is wiring only.

import {
  createDiffWorkbenchBridge,
  type DiffWorkbenchBridge,
  type DiffWorkbenchBridgeCapabilities,
  type DiffWorkbenchBridgeRpc,
  type DiffWorkbenchBridgeSnapshot,
} from "./diff-workbench-bridge.js";
import type { WorkbenchTab } from "../components/workbench/workbench-tabs-store.js";
import type {
  WorkbenchTabCloseEventDetail,
  WorkbenchTabSelectEventDetail,
} from "../components/workbench/metre-workbench-pane.js";
import type { ThreadEventEnvelope } from "../transport/rpc-types.js";

export interface DiffWorkbenchModelFields {
  readonly diffText: string;
  readonly workbenchTabs: readonly WorkbenchTab[];
  readonly workbenchActiveTabId: string | null;
  readonly workbenchActiveContent: string | null;
  readonly workbenchActiveError?: string | null;
}

/** Projects a bridge snapshot onto the four live-model fields `metre-app.ts` renders. */
export function projectDiffWorkbenchModel(snapshot: DiffWorkbenchBridgeSnapshot): DiffWorkbenchModelFields {
  return {
    diffText: snapshot.diffText,
    workbenchTabs: snapshot.tabsState.tabs,
    workbenchActiveTabId: snapshot.tabsState.activeTabId,
    workbenchActiveContent: snapshot.activeContent,
    workbenchActiveError: snapshot.tabsState.activeTabId
      ? snapshot.tabOutputs[snapshot.tabsState.activeTabId]?.error ?? null
      : null,
  };
}

export interface DiffWorkbenchWireTarget {
  addEventListener(type: string, listener: EventListener): void;
  removeEventListener(type: string, listener: EventListener): void;
}

export interface BindDiffWorkbenchOptions {
  readonly target: DiffWorkbenchWireTarget;
  readonly rpc?: DiffWorkbenchBridgeRpc;
  readonly getConnectionState: () => string;
  readonly onChange: () => void;
  readonly capabilities?: DiffWorkbenchBridgeCapabilities;
  readonly sessionFileRead?: boolean;
}

export interface DiffWorkbenchWireHandle {
  getModelFields(): DiffWorkbenchModelFields;
  getBridge(): DiffWorkbenchBridge;
  setActiveThread(threadId: string | null): void;
  refreshActiveDiff(): Promise<void>;
  ingestThreadEvent(envelope: ThreadEventEnvelope): void;
  ingestGatewayEvent(event: { readonly event: string; readonly payload?: unknown }): void;
  dispose(): void;
}

function extractTabId(detail: { readonly tabId?: string } | undefined): string | null {
  const tabId = detail?.tabId;
  return typeof tabId === "string" && tabId.length > 0 ? tabId : null;
}

/**
 * Binds a `DiffWorkbenchBridge` to live gateway/thread data for `main.ts`'s
 * `bootstrap()`. Default capabilities enable terminal tabs (so `terminal.data`
 * / `terminal.exit` gateway events always open/update a tab) and the
 * event-aggregated diff path (so `agent_patch` / `turn_item.updated` thread
 * events always populate `diffText`), while leaving `fileRead` and `diffRpc`
 * off by default: native session file reads are opt-in, and `diffRpc`
 * would otherwise spam a standalone gateway with an unsupported RPC method
 * on every thread switch.
 */
export function bindDiffWorkbenchLive(options: BindDiffWorkbenchOptions): DiffWorkbenchWireHandle {
  const capabilities: Required<DiffWorkbenchBridgeCapabilities> = {
    fileRead: options.capabilities?.fileRead ?? false,
    terminal: options.capabilities?.terminal ?? true,
    diffRpc: options.capabilities?.diffRpc ?? false,
  };
  const bridge = createDiffWorkbenchBridge({
    rpc: options.rpc,
    capabilities,
    sessionFileRead: options.sessionFileRead,
  });

  let disposed = false;
  let activeThreadId: string | null = null;

  const unsubscribe = bridge.subscribe(() => {
    if (!disposed) {
      options.onChange();
    }
  });

  const handleTabSelect = (event: Event): void => {
    const tabId = extractTabId((event as CustomEvent<WorkbenchTabSelectEventDetail>).detail);
    if (tabId !== null) {
      bridge.selectTab(tabId);
    }
  };

  const handleTabClose = (event: Event): void => {
    const tabId = extractTabId((event as CustomEvent<WorkbenchTabCloseEventDetail>).detail);
    if (tabId !== null) {
      bridge.closeTab(tabId);
    }
  };

  options.target.addEventListener("workbench-tab-select", handleTabSelect);
  options.target.addEventListener("workbench-tab-close", handleTabClose);

  async function refreshActiveDiff(): Promise<void> {
    if (disposed || !activeThreadId || !capabilities.diffRpc) {
      return;
    }
    if (options.getConnectionState() !== "connected") {
      return;
    }
    await bridge.refreshDiff(activeThreadId);
  }

  return {
    getModelFields(): DiffWorkbenchModelFields {
      return projectDiffWorkbenchModel(bridge.getSnapshot());
    },
    getBridge(): DiffWorkbenchBridge {
      return bridge;
    },
    setActiveThread(threadId: string | null): void {
      activeThreadId = threadId;
      bridge.setActiveThread(threadId);
      void refreshActiveDiff();
    },
    refreshActiveDiff,
    ingestThreadEvent(envelope: ThreadEventEnvelope): void {
      if (!disposed) {
        bridge.ingestThreadEvent(envelope);
      }
    },
    ingestGatewayEvent(event: { readonly event: string; readonly payload?: unknown }): void {
      if (disposed) {
        return;
      }
      if (event.event === "terminal.data" || event.event === "terminal.exit") {
        bridge.ingestTerminalEvent(event.event, event.payload);
      }
    },
    dispose(): void {
      disposed = true;
      options.target.removeEventListener("workbench-tab-select", handleTabSelect);
      options.target.removeEventListener("workbench-tab-close", handleTabClose);
      unsubscribe();
      bridge.dispose();
    },
  };
}
