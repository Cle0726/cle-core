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
 * The real client has no third positional timeout argument. Per this codebase's
 * existing convention (`lib/channels/index.ts`, `pages/chat/realtime-talk-shared.ts`),
 * a timeout travels as a `timeoutMs` field folded into the params object and is
 * enforced server-side over the wire — it is never passed positionally to
 * `client.request`. This mirrors the legacy `sessions.usage` call
 * (`gwRequest('sessions.usage', {key}, 15000)`), whose real timeout enforcement
 * lived in `laolao-sidebar.js`'s own `gwRequest(method, params, timeoutMs)`
 * socket wrapper — a shape the real `client.request(method, params)` here does
 * not have, so folding into params is the only way to preserve the contract.
 */
export function createSessionBoardGatewayRequest(
  client: SessionBoardClient,
): SessionBoardGatewayRequest {
  return (method, params, timeoutMs) => {
    const merged = timeoutMs == null ? params : { ...params, timeoutMs };
    return client.request(method, merged);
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
