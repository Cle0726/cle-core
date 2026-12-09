// Standalone Metre boot seam: the app element already receives these ports.
import { unsafeCSS } from "lit";
import memoryOverlayCss from "../styles/boot/843-memory-editor.css?inline";
import type { MemoryEditorBridgeSnapshot } from "../controllers/memory-editor-bridge.js";
import {
  bindMemoryEditorLive,
  type MemoryEditorWireHandle,
  type MemoryEditorWireTarget,
} from "../controllers/memory-editor-wire.js";
import type { ThreadRpc } from "../transport/thread-stream-client.js";

export const memoryOverlayStyles = unsafeCSS(memoryOverlayCss);

interface MemoryEditorBootPorts {
  readonly target: MemoryEditorWireTarget;
  readonly getConnectionState: () => string;
  readonly onChange: () => void;
}

interface MemoryEditorContext {
  readonly rpc: ThreadRpc | null;
  readonly sessionKey: string | null;
  readonly locked: boolean;
}

export function install(ports: MemoryEditorBootPorts) {
  let wire: MemoryEditorWireHandle | null = null;
  let wiredRpc: ThreadRpc | null = null;
  let wiredSession: string | null = null;

  function dispose(): void {
    wire?.dispose();
    wire = null;
    wiredRpc = null;
    wiredSession = null;
  }

  return {
    sync({ rpc, sessionKey, locked }: MemoryEditorContext): void {
      if (!rpc || !sessionKey) {
        dispose();
        return;
      }
      if (!wire || wiredRpc !== rpc || wiredSession !== sessionKey) {
        // Bind a fresh projection for each session. In-flight responses from
        // the previous wire cannot repaint or expose another project's items.
        dispose();
        wire = bindMemoryEditorLive({
          ...ports,
          rpc: {
            request<T>(method: string, params?: unknown): Promise<T> {
              // MemoryEditorBridge sends structured RPC parameter objects.
              return rpc.request(method, (params ?? {}) as Readonly<Record<string, unknown>>) as Promise<T>;
            },
          },
          initialSessionKey: sessionKey,
        });
        wiredRpc = rpc;
        wiredSession = sessionKey;
      }
      wire.syncContext({ sessionKey, locked });
    },
    getSnapshot(): MemoryEditorBridgeSnapshot | null {
      return wire?.getModelFields().memoryEditor ?? null;
    },
    dispose,
  };
}
