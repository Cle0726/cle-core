// Dependency-injected gateway WebSocket client. Owns the connect handshake,
// request/response correlation, tick tracking, and exponential-backoff reconnect.
// No DOM access, no globals, no timers beyond the injected scheduler.

import type {
  GatewayEventFrame,
  GatewayHelloOk,
  GatewayResponseFrame,
  ThreadEventEnvelope,
} from "./rpc-types.js";
import { isThreadEventEnvelope } from "./rpc-types.js";

export const PROTOCOL_VERSION = 4;
export const MIN_CLIENT_PROTOCOL_VERSION = 4;
export const CONNECT_TIMEOUT_MS = 15_000;
export const RECONNECT_BASE_DELAY_MS = 500;
export const RECONNECT_MAX_DELAY_MS = 30_000;

export interface GatewaySocket {
  readonly readyState: number;
  send(data: string): void;
  close(): void;
  addEventListener(type: string, listener: (event?: { readonly data?: unknown }) => void): void;
}

export interface GatewaySocketFactory {
  connect(url: string): GatewaySocket;
}

export interface Scheduler {
  setTimeout(fn: () => void, delayMs: number): unknown;
  clearTimeout(handle: unknown): void;
}

export interface GatewayClientPorts {
  readonly socketFactory: GatewaySocketFactory;
  readonly scheduler: Scheduler;
  readonly url: string;
  readonly token?: string;
  readonly clientId?: string;
  readonly clientVersion?: string;
  readonly platform?: string;
  readonly scopes?: readonly string[];
  readonly connectTimeoutMs?: number;
  readonly reconnectBaseDelayMs?: number;
  readonly reconnectMaxDelayMs?: number;
}

export type GatewayConnectionState = "disconnected" | "connecting" | "connected" | "reconnecting";

/**
 * Why a request was rejected for lack of a live socket:
 * - `"not-connected"`: rejected before sending (no socket / handshake not done yet).
 * - `"disconnected"`: the socket closed while the request was in flight; the gateway may or may
 *   not have received it, so callers retrying must reuse the same idempotency key.
 */
export type GatewayConnectionErrorCode = "not-connected" | "disconnected";

const CONNECTION_ERROR_MESSAGES: Readonly<Record<GatewayConnectionErrorCode, string>> = {
  "not-connected": "gateway not connected",
  disconnected: "gateway disconnected",
};

/** Rejection for a request that never got (or lost) its socket. The message text is kept as-is. */
export class GatewayConnectionError extends Error {
  readonly code: GatewayConnectionErrorCode;

  constructor(code: GatewayConnectionErrorCode) {
    super(CONNECTION_ERROR_MESSAGES[code]);
    this.name = "GatewayConnectionError";
    this.code = code;
  }
}

/** True when `error` is a connection loss (before or during the request), not a server reply. */
export function isGatewayConnectionError(error: unknown): error is GatewayConnectionError {
  return error instanceof GatewayConnectionError;
}

interface PendingRequest {
  readonly resolve: (payload: unknown) => void;
  readonly reject: (error: Error) => void;
  readonly timer: unknown;
}

export class GatewayClient {
  private socket: GatewaySocket | null = null;
  private state: GatewayConnectionState = "disconnected";
  private generation = 0;
  private requestId = 0;
  private readonly pending = new Map<string, PendingRequest>();
  private hello: GatewayHelloOk | null = null;
  private reconnectAttempt = 0;
  private reconnectTimer: unknown = null;
  private connectTimer: unknown = null;
  private connectNonce: string | null = null;
  private connectSent = false;
  private lastTickAt: number | null = null;
  private readonly eventListeners = new Set<(event: GatewayEventFrame) => void>();
  private readonly stateListeners = new Set<(state: GatewayConnectionState) => void>();
  private readonly threadEventListeners = new Set<(envelope: ThreadEventEnvelope) => void>();
  private disposed = false;
  private intentionallyClosed = false;

  constructor(private readonly ports: GatewayClientPorts) {}

  getState(): GatewayConnectionState {
    return this.state;
  }

  getHello(): GatewayHelloOk | null {
    return this.hello;
  }

  getChallengeNonce(): string | null {
    return this.connectNonce;
  }

  start(): void {
    if (this.disposed || this.socket) {
      return;
    }
    this.intentionallyClosed = false;
    this.openSocket();
  }

  stop(): void {
    this.intentionallyClosed = true;
    this.clearReconnect();
    this.clearConnectTimeout();
    this.rejectAllPending(new Error("gateway client stopped"));
    this.hello = null;
    this.connectSent = false;
    this.closeSocket();
    this.updateState("disconnected");
  }

  dispose(): void {
    this.stop();
    this.disposed = true;
    this.eventListeners.clear();
    this.stateListeners.clear();
    this.threadEventListeners.clear();
  }

  onState(listener: (state: GatewayConnectionState) => void): () => void {
    this.stateListeners.add(listener);
    return () => this.stateListeners.delete(listener);
  }

  onEvent(listener: (event: GatewayEventFrame) => void): () => void {
    this.eventListeners.add(listener);
    return () => this.eventListeners.delete(listener);
  }

  onThreadEvent(listener: (envelope: ThreadEventEnvelope) => void): () => void {
    this.threadEventListeners.add(listener);
    return () => this.threadEventListeners.delete(listener);
  }

  request(method: string, params: Readonly<Record<string, unknown>> = {}): Promise<unknown> {
    if (!this.socket || this.socket.readyState !== 1 || !this.hello) {
      return Promise.reject(new GatewayConnectionError("not-connected"));
    }
    const socket = this.socket;
    const id = `m-${++this.requestId}`;
    return new Promise<unknown>((resolve, reject) => {
      const serialized = JSON.stringify({ type: "req", id, method, params });
      const timer = this.ports.scheduler.setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`request timeout: ${method}`));
      }, this.ports.connectTimeoutMs ?? CONNECT_TIMEOUT_MS);
      this.pending.set(id, { resolve, reject, timer });
      try {
        if (this.socket !== socket || socket.readyState !== 1) {
          throw new GatewayConnectionError("disconnected");
        }
        socket.send(serialized);
      } catch {
        if (this.socket === socket) {
          this.handleClose(socket);
        } else {
          this.pending.delete(id);
          this.ports.scheduler.clearTimeout(timer);
          reject(new GatewayConnectionError("disconnected"));
        }
      }
    });
  }

  /** Test seam: delivers a parsed frame as if it arrived on the socket. */
  handleFrame(raw: unknown): void {
    let frame: unknown;
    try {
      frame = typeof raw === "string" ? JSON.parse(raw) : raw;
    } catch {
      return;
    }
    if (typeof frame !== "object" || frame === null) {
      return;
    }
    const candidate = frame as Record<string, unknown>;
    if (candidate.type === "event") {
      this.handleEvent(candidate as unknown as GatewayEventFrame);
      return;
    }
    if (candidate.type === "res" && typeof candidate.id === "string" && typeof candidate.ok === "boolean") {
      this.handleResponse(candidate as unknown as GatewayResponseFrame);
    }
  }

  // State listeners run synchronously and may stop the client or start a replacement.
  private canOpenSocket(): boolean {
    return !this.disposed && !this.intentionallyClosed && !this.socket;
  }

  private openSocket(): void {
    this.clearReconnect();
    this.updateState(this.reconnectAttempt > 0 ? "reconnecting" : "connecting");
    if (!this.canOpenSocket()) {
      return;
    }
    const socket = this.ports.socketFactory.connect(this.ports.url);
    this.socket = socket;
    this.hello = null;
    this.connectNonce = null;
    this.connectSent = false;
    socket.addEventListener("open", () => this.handleOpen(socket));
    socket.addEventListener("message", (event) => {
      if (this.socket === socket) {
        this.handleFrame(event?.data);
      }
    });
    socket.addEventListener("close", () => this.handleClose(socket));
    socket.addEventListener("error", () => this.handleClose(socket));
    this.setConnectTimeout();
  }

  private handleOpen(socket?: GatewaySocket): void {
    if (socket && this.socket !== socket) {
      return;
    }
    if (this.connectNonce === null || this.connectSent) {
      return; // one connect request per socket, sent only after connect.challenge
    }
    if (!this.socket || this.socket.readyState !== 1) {
      return;
    }
    this.connectSent = true;
    const platform = this.ports.platform?.trim() || "web";
    const scopes =
      this.ports.scopes && this.ports.scopes.length > 0
        ? [...this.ports.scopes]
        : ["operator.read"];
    this.sendFrame({
      type: "req",
      id: `connect-${++this.generation}`,
      method: "connect",
      params: {
        minProtocol: MIN_CLIENT_PROTOCOL_VERSION,
        maxProtocol: PROTOCOL_VERSION,
        client: {
          id: this.ports.clientId ?? "openclaw-control-ui",
          version: this.ports.clientVersion ?? "metre-web",
          platform,
          mode: "webchat",
        },
        role: "operator",
        scopes,
        caps: [],
        ...(this.ports.token ? { auth: { token: this.ports.token } } : {}),
      },
    });
  }

  private handleEvent(event: GatewayEventFrame): void {
    if (event.event === "connect.challenge") {
      const payload = event.payload as { nonce?: unknown } | undefined;
      if (payload && typeof payload.nonce === "string" && payload.nonce.length > 0) {
        this.connectNonce = payload.nonce;
        this.handleOpen();
      }
      return;
    }
    if (event.event === "tick") {
      this.lastTickAt = Date.now();
    }
    if (event.event === "thread.event" && isThreadEventEnvelope(event.payload)) {
      for (const listener of this.threadEventListeners) {
        listener(event.payload);
      }
    }
    for (const listener of this.eventListeners) {
      listener(event);
    }
  }

  private handleResponse(frame: GatewayResponseFrame): void {
    if (frame.type === "res" && frame.id.startsWith("connect-")) {
      if (!this.connectSent || this.hello || frame.id !== `connect-${this.generation}`) {
        return;
      }
      if (!frame.ok) {
        this.socket?.close();
        return;
      }
      const payload = frame.payload;
      if (
        typeof payload !== "object" || payload === null ||
        (payload as { type?: unknown }).type !== "hello-ok" ||
        (payload as { protocol?: unknown }).protocol !== PROTOCOL_VERSION
      ) {
        this.socket?.close();
        return;
      }
      this.clearConnectTimeout();
      this.reconnectAttempt = 0;
      this.hello = payload as GatewayHelloOk;
      this.updateState("connected");
      return;
    }
    const pending = this.pending.get(frame.id);
    if (!pending) {
      return;
    }
    this.pending.delete(frame.id);
    this.ports.scheduler.clearTimeout(pending.timer);
    if (frame.ok) {
      pending.resolve(frame.payload);
    } else {
      pending.reject(new Error(frame.error?.message ?? `request failed: ${frame.id}`));
    }
  }

  private handleClose(socket?: GatewaySocket): void {
    if (this.disposed || this.intentionallyClosed) {
      return;
    }
    if (socket && this.socket !== socket) {
      return;
    }
    const previousSocket = this.socket;
    this.socket = null;
    if (previousSocket && previousSocket.readyState < 2) {
      previousSocket.close();
    }
    this.hello = null;
    this.connectSent = false;
    this.clearConnectTimeout();
    this.rejectAllPending(new GatewayConnectionError("disconnected"));
    this.updateState("reconnecting");
    if (!this.canOpenSocket()) {
      return;
    }
    const base = this.ports.reconnectBaseDelayMs ?? RECONNECT_BASE_DELAY_MS;
    const max = this.ports.reconnectMaxDelayMs ?? RECONNECT_MAX_DELAY_MS;
    const delay = Math.min(max, base * 2 ** Math.min(this.reconnectAttempt, 10));
    this.reconnectAttempt += 1;
    this.reconnectTimer = this.ports.scheduler.setTimeout(() => this.openSocket(), delay);
  }

  private sendFrame(frame: unknown): void {
    if (!this.socket || this.socket.readyState !== 1) {
      return;
    }
    const socket = this.socket;
    const serialized = JSON.stringify(frame);
    try {
      socket.send(serialized);
    } catch {
      this.handleClose(socket);
    }
  }

  private setConnectTimeout(): void {
    this.clearConnectTimeout();
    this.connectTimer = this.ports.scheduler.setTimeout(() => {
      if (this.state !== "connected") {
        this.socket?.close();
      }
    }, this.ports.connectTimeoutMs ?? CONNECT_TIMEOUT_MS);
  }

  private clearConnectTimeout(): void {
    if (this.connectTimer !== undefined && this.connectTimer !== null) {
      this.ports.scheduler.clearTimeout(this.connectTimer);
      this.connectTimer = null;
    }
  }

  private clearReconnect(): void {
    if (this.reconnectTimer !== undefined && this.reconnectTimer !== null) {
      this.ports.scheduler.clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }

  private closeSocket(): void {
    if (!this.socket) {
      return;
    }
    const socket = this.socket;
    this.socket = null;
    socket.close();
  }

  private rejectAllPending(error: Error): void {
    for (const [id, pending] of this.pending) {
      this.ports.scheduler.clearTimeout(pending.timer);
      pending.reject(error);
      this.pending.delete(id);
    }
  }

  private updateState(next: GatewayConnectionState): void {
    if (next === this.state) {
      return;
    }
    this.state = next;
    for (const listener of this.stateListeners) {
      listener(next);
    }
  }
}
