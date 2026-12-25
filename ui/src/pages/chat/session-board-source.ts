/**
 * K6-9c: thin real-RPC wiring for the session-board pure engine
 * ({@link ./session-board-data.ts}). No DOM mounting, no `window.Pinkie.*`
 * global assignment here — cross-module access to the pure engine goes
 * through `window.Pinkie.enginesSync` (see `./pinkie-engines.ts`), and the
 * sidebar-pill / slide-out-panel UI that reads a live board instance is a
 * separate, not-yet-built wiring step (mirrors how `laolao-session-board.js`
 * is a UI file entirely separate from `laolao-session-board-data.js` in the
 * legacy injections).
 */
import {
  createSessionBoard,
  type SessionBoard,
  type SessionBoardDeps,
  type SessionBoardGatewayRequest,
  type SessionBoardNativeBridge,
} from "./session-board-data.ts";

/** Shape of the real gateway client's request method: two arguments, no timeout. */
export type SessionBoardClient = {
  request: (method: string, params?: unknown) => Promise<unknown>;
};

/**
 * Adapts a real two-argument gateway client into the `SessionBoardGatewayRequest`
 * contract the pure engine expects (`(method, params?, timeoutMs?) => Promise<unknown>`).
 *
 * The gateway validates params against each RPC's schema. Unlike the legacy
 * sidebar socket wrapper, the native client has no timeout argument; apply
 * the deadline locally rather than sending an unsupported `timeoutMs` field
 * (in particular, `sessions.usage` rejects additional properties).
 */
export function createSessionBoardGatewayRequest(
  client: SessionBoardClient,
): SessionBoardGatewayRequest {
  return async (method, params, timeoutMs) => {
    const pending = client.request(method, params);
    if (timeoutMs == null) {
      return pending;
    }
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(
        () => reject(new Error("Session board gateway request timeout")),
        timeoutMs,
      );
    });
    try {
      return await Promise.race([pending, timeout]);
    } finally {
      clearTimeout(timer);
    }
  };
}

export interface SessionBoardSourceOptions {
  /** Real gateway client; only `request(method, params)` is used. */
  client: SessionBoardClient;
  /** Real `EventTarget` to observe gateway/session-list events on (e.g. `window`). */
  target?: EventTarget | null;
  /** Real native-shell bridge for `open(key)`, when available. */
  nativeBridge?: SessionBoardNativeBridge | null;
  now?: () => number;
}

/**
 * Builds a live `SessionBoard` instance wired to a real gateway client.
 * Pure plumbing: does not touch the DOM and does not assign any
 * `window.Pinkie.*` property.
 */
export function createSessionBoardSource(options: SessionBoardSourceOptions): SessionBoard {
  const deps: SessionBoardDeps = {
    gwRequest: createSessionBoardGatewayRequest(options.client),
    target: (options.target ?? null) as SessionBoardDeps["target"],
    nativeBridge: options.nativeBridge ?? null,
    now: options.now,
  };
  return createSessionBoard(deps);
}
