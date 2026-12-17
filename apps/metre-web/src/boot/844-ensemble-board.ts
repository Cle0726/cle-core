// One source for Metre's board: the standalone shell's existing controller
// owns the polling lifecycle; the app only reads that same state.
import { unsafeCSS } from "lit";
import scoreDetailsCss from "../styles/boot/844-ensemble-board.css?inline";
import {
  BoardActionsController,
  type BoardActionsRpc,
} from "../controllers/board-actions-controller.js";
import type { BoardControllerState } from "../controllers/board-controller.js";
import type { ThreadRpc } from "../transport/thread-stream-client.js";

export const scoreDetailsStyles = unsafeCSS(scoreDetailsCss);

type CurrentBoard = () => BoardControllerState;
const shellBoards = new WeakMap<ThreadRpc, CurrentBoard>();

export function provideShellBoard(rpc: ThreadRpc, current: CurrentBoard): () => void {
  shellBoards.set(rpc, current);
  return () => {
    if (shellBoards.get(rpc) === current) {
      shellBoards.delete(rpc);
    }
  };
}

interface BoardContext {
  readonly rpc: ThreadRpc | null;
  readonly sessionKey: string | null;
  readonly connected: boolean;
  readonly locked: boolean;
}

export function install(onChange: () => void) {
  let rpc: ThreadRpc | null = null;
  let sessionKey: string | null = null;
  let actions: BoardActionsController | null = null;
  let unsubscribe: (() => void) | null = null;
  let locked = false;

  function dispose(): void {
    unsubscribe?.();
    unsubscribe = null;
    actions?.setConnected(false);
    actions = null;
    rpc = null;
    sessionKey = null;
    locked = false;
  }

  return {
    sync(context: BoardContext): void {
      if (rpc !== context.rpc || sessionKey !== context.sessionKey) {
        dispose();
        rpc = context.rpc;
        sessionKey = context.sessionKey;
        if (rpc && sessionKey) {
          const gateway = rpc;
          const actionRpc: BoardActionsRpc = {
            request<T>(method: string, params?: unknown): Promise<T> {
              return gateway.request(method, (params ?? {}) as Readonly<Record<string, unknown>>) as Promise<T>;
            },
          };
          actions = new BoardActionsController(actionRpc, sessionKey);
          unsubscribe = actions.subscribe(onChange);
        }
      }
      locked = context.locked;
      actions?.setConnected(context.connected);
      actions?.setLocked(locked);
    },
    getState(): BoardControllerState | null {
      return !locked && rpc ? (shellBoards.get(rpc)?.() ?? null) : null;
    },
    getActions(): BoardActionsController | null {
      return actions;
    },
    dispose,
  };
}
