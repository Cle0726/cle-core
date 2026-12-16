// Wires the project-memory editor panel's DOM events to `MemoryEditorBridge`. This file owns
// no gateway details and no rendering -- it only listens for the panel's CustomEvents, forwards
// them to the bridge, and exposes the bridge's snapshot as model fields for the host view to
// read. See `memory-editor-bridge.ts` for the RPC round-trips and `metre-memory-editor.ts` for
// the event contract this binds to.

import {
  MemoryEditorBridge,
  type MemoryEditorBridgeSnapshot,
  type MemoryEditorRpc,
} from "./memory-editor-bridge.js";
import type { MemoryEditCommittedEventDetail } from "../components/memory-editor/metre-memory-editor.js";

export interface MemoryEditorWireModelFields {
  readonly memoryEditor: MemoryEditorBridgeSnapshot;
}

export interface MemoryEditorWireTarget {
  addEventListener(type: string, listener: EventListener): void;
  removeEventListener(type: string, listener: EventListener): void;
}

export interface BindMemoryEditorOptions {
  readonly target: MemoryEditorWireTarget;
  readonly rpc: MemoryEditorRpc;
  readonly getConnectionState: () => string;
  readonly onChange: () => void;
  readonly initialSessionKey?: string;
}

export interface MemoryEditorWireHandle {
  getModelFields(): MemoryEditorWireModelFields;
  getBridge(): MemoryEditorBridge;
  syncContext(context: { readonly sessionKey: string | null; readonly locked: boolean }): void;
  loadIfConnected(): Promise<void>;
  dispose(): void;
}

const CONNECTED_STATE = "connected";

export function bindMemoryEditorLive(options: BindMemoryEditorOptions): MemoryEditorWireHandle {
  const bridge = new MemoryEditorBridge(options.rpc, options.initialSessionKey ?? "");
  let disposed = false;

  const unsubscribe = bridge.subscribe(() => {
    if (!disposed) {
      options.onChange();
    }
  });

  const loadIfConnected = async (): Promise<void> => {
    if (!disposed && options.getConnectionState() === CONNECTED_STATE) {
      await bridge.load();
    }
  };

  const onMemoryOpen = (): void => {
    void loadIfConnected();
  };

  const onEditCommitted = (event: Event): void => {
    const detail = (event as CustomEvent<MemoryEditCommittedEventDetail>).detail;
    if (detail && typeof detail.id === "string" && typeof detail.text === "string") {
      void bridge.editItem(detail.id, detail.text);
    }
  };

  const onPin = (event: Event): void => {
    const detail = (event as CustomEvent<{ readonly id?: string; readonly pinned?: boolean }>)
      .detail;
    if (detail && typeof detail.id === "string" && typeof detail.pinned === "boolean") {
      void bridge.togglePin(detail.id, detail.pinned);
    }
  };

  const onDelete = (event: Event): void => {
    const detail = (event as CustomEvent<{ readonly id?: string }>).detail;
    if (detail && typeof detail.id === "string") {
      void bridge.deleteItem(detail.id);
    }
  };

  const onClearError = (): void => {
    bridge.clearError();
  };

  options.target.addEventListener("metre-memory-open", onMemoryOpen);
  options.target.addEventListener("memory-edit-committed", onEditCommitted);
  options.target.addEventListener("metre-memory-pin", onPin);
  options.target.addEventListener("metre-memory-delete", onDelete);
  options.target.addEventListener("metre-memory-clear-error", onClearError);

  return {
    getModelFields(): MemoryEditorWireModelFields {
      return { memoryEditor: bridge.getSnapshot() };
    },
    getBridge(): MemoryEditorBridge {
      return bridge;
    },
    syncContext(context: { readonly sessionKey: string | null; readonly locked: boolean }): void {
      if (disposed) {
        return;
      }
      bridge.setSessionKey(context.sessionKey ?? "");
      bridge.setLocked(context.locked);
    },
    loadIfConnected,
    dispose(): void {
      disposed = true;
      options.target.removeEventListener("metre-memory-open", onMemoryOpen);
      options.target.removeEventListener("memory-edit-committed", onEditCommitted);
      options.target.removeEventListener("metre-memory-pin", onPin);
      options.target.removeEventListener("metre-memory-delete", onDelete);
      options.target.removeEventListener("metre-memory-clear-error", onClearError);
      unsubscribe();
      bridge.dispose();
    },
  };
}
