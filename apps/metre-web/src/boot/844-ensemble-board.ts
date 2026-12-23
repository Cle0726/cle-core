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
type ShellBoard = { current: CurrentBoard; parentThreadId: (() => string | null) | undefined };
const shellBoards = new WeakMap<ThreadRpc, ShellBoard>();

function actionParent(board: ShellBoard | undefined, selected: string | null): string | null {
  if (!selected || !board) {
    return selected;
  }
  const scoped = board.parentThreadId?.()?.trim();
  if (scoped) {
    return scoped;
  }
  // Older shell providers publish only the snapshot. A projected root may
  // be named by its children without having a voice row of its own.
  const voices = board.current().snapshot?.voices ?? [];
  const parents = new Map(voices.map((voice) => [voice.threadId, voice.parentThreadId]));
  const seen = new Set<string>();
  let id = selected;
  while (!seen.has(id)) {
    seen.add(id);
    const parent = parents.get(id);
    if (!parent) {
      return id;
    }
    id = parent;
  }
  return selected;
}

export function provideShellBoard(
  rpc: ThreadRpc,
  current: CurrentBoard,
  parentThreadId?: () => string | null,
): () => void {
  const board: ShellBoard = { current, parentThreadId };
  shellBoards.set(rpc, board);
  return () => {
    if (shellBoards.get(rpc) === board) {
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
  let parentThreadId: string | null = null;
  let actions: BoardActionsController | null = null;
  let unsubscribe: (() => void) | null = null;
  let locked = false;

  function dispose(): void {
    unsubscribe?.();
    unsubscribe = null;
    actions?.setConnected(false);
    actions = null;
    rpc = null;
    parentThreadId = null;
    locked = false;
  }

  return {
    sync(context: BoardContext): void {
      const parent = actionParent(
        context.rpc ? shellBoards.get(context.rpc) : undefined,
        context.sessionKey,
      );
      if (rpc !== context.rpc || parentThreadId !== parent) {
        dispose();
        rpc = context.rpc;
        parentThreadId = parent;
        if (rpc && parentThreadId) {
          const gateway = rpc;
          const actionRpc: BoardActionsRpc = {
            request<T>(method: string, params?: unknown): Promise<T> {
              return gateway.request(method, (params ?? {}) as Readonly<Record<string, unknown>>) as Promise<T>;
            },
          };
          actions = new BoardActionsController(actionRpc, parentThreadId);
          unsubscribe = actions.subscribe(onChange);
        }
      }
      locked = context.locked;
      actions?.setConnected(context.connected);
      actions?.setLocked(locked);
    },
    getState(): BoardControllerState | null {
      return !locked && rpc ? (shellBoards.get(rpc)?.current() ?? null) : null;
    },
    getActions(): BoardActionsController | null {
      return actions;
    },
    dispose,
  };
}
