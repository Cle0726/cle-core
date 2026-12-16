/**
 * K6 session-board-data boot: native replacement for super-pinkie
 * `ui/injections/laolao-session-board-data.js` — the live `window.Pinkie.sessionBoard`
 * instance the injected UI layers (`laolao-session-board.js`, the Metre console)
 * read from.
 *
 * Wires the existing pure engine (`createSessionBoard` in `./session-board-data.ts`)
 * to the real window exactly like the injection's tail:
 * - the gateway is read lazily from `window.__laolaoSidebar.gwRequest` on every
 *   call (never written), so a sidebar that connects later still works and a
 *   missing one reads as an empty board;
 * - gateway / session-list events arrive on `window` (`pinkie:gateway-event`,
 *   `laolao:sessions-changed`, `pinkie:sidebar-gateway-lost` / `-ready`);
 * - `open(key)` and tool phrases go through `window.__pinkieNativeBridge` /
 *   `window.__pinkieToolKind`, also read at call time.
 *
 * Publishes the instance on `Pinkie.sessionBoard` and fires
 * `pinkie:session-board-ready`. No DOM access. Inert when a legacy injection
 * already owns `Pinkie.sessionBoard`.
 */
import {
  createSessionBoard,
  type SessionBoard,
  type SessionBoardEventTarget,
  type SessionBoardGatewayRequest,
  type SessionBoardNativeBridge,
  type ToolKindApi,
} from "./session-board-data.ts";

export const SESSION_BOARD_READY_EVENT = "pinkie:session-board-ready";

const SIDEBAR_KEY = "__laolaoSidebar";
const NATIVE_BRIDGE_KEY = "__pinkieNativeBridge";
const TOOL_KIND_KEY = "__pinkieToolKind";

export type SessionBoardDataTarget = Record<string, unknown> &
  Partial<Pick<Window, "addEventListener" | "removeEventListener" | "dispatchEvent">>;

export interface SessionBoardDataHandle {
  board: SessionBoard;
  /** Stops the board, drops its listeners and frees `Pinkie.sessionBoard` if still ours. */
  dispose: () => void;
}

function asObject(value: unknown): Record<string, unknown> | null | undefined {
  if (value === null || value === undefined) {
    return value;
  }
  return typeof value === "object" ? (value as Record<string, unknown>) : null;
}

/** Installs `Pinkie.sessionBoard`. Returns its handle, or null when the slot is taken. */
export function installSessionBoardData(
  win: SessionBoardDataTarget = globalThis as unknown as SessionBoardDataTarget,
): SessionBoardDataHandle | null {
  const pinkieIn = asObject(win.Pinkie);
  if (pinkieIn === null) {
    return null;
  }
  if (pinkieIn && pinkieIn.sessionBoard) {
    return null;
  }

  const gwRequest: SessionBoardGatewayRequest = async (method, params, timeoutMs) => {
    const sidebar = asObject(win[SIDEBAR_KEY]);
    const request = sidebar?.gwRequest;
    return typeof request === "function"
      ? (request as SessionBoardGatewayRequest).call(sidebar, method, params, timeoutMs)
      : undefined;
  };

  const nativeBridge: SessionBoardNativeBridge = {
    openSession: (key) => {
      const bridge = asObject(win[NATIVE_BRIDGE_KEY]) as
        | SessionBoardNativeBridge
        | null
        | undefined;
      return typeof bridge?.openSession === "function" ? bridge.openSession(key) : undefined;
    },
  };

  const toolKindApi = () => asObject(win[TOOL_KIND_KEY]) as ToolKindApi | null | undefined;
  const toolKind: ToolKindApi = {
    refine: (kind, name, args, context) => {
      const refine = toolKindApi()?.refine;
      return typeof refine === "function" ? refine(kind, name, args, context) : "";
    },
    ing: (kind) => {
      const ing = toolKindApi()?.ing;
      return typeof ing === "function" ? ing(kind) : "";
    },
    get ING() {
      return toolKindApi()?.ING;
    },
  };

  const target =
    typeof win.addEventListener === "function" ? (win as unknown as SessionBoardEventTarget) : null;
  const board = createSessionBoard({ gwRequest, target, nativeBridge, toolKind });

  const pinkie = pinkieIn ?? {};
  if (pinkie !== pinkieIn) {
    win.Pinkie = pinkie;
  }
  pinkie.sessionBoard = board;

  if (typeof win.dispatchEvent === "function") {
    try {
      win.dispatchEvent(new CustomEvent(SESSION_BOARD_READY_EVENT, { detail: board }));
    } catch {
      // A listener threw; the board is published either way, like the injection.
    }
  }

  return {
    board,
    dispose: () => {
      board.dispose();
      const current = asObject(win.Pinkie);
      if (current?.sessionBoard === board) {
        delete current.sessionBoard;
      }
    },
  };
}
