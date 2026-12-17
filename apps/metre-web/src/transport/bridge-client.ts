// Strongly typed client for the K8-3 PR-0b `agents.bridge.*` gateway RPCs
// (agents.bridge.start/sendTurn/stop/respondApproval/getSession/listSessions),
// with a typed read-only fallback onto the legacy `pinkie.engines.status`
// plugin surface for gateways that have not yet rolled out the newer RPC
// family.
//
// Zero credential storage or printing: tokens/auth material never pass
// through this module -- the underlying `rpc` port owns the connect
// handshake. Write operations (start/sendTurn/stop/respondApproval) reject
// immediately with a Chinese-language reason while the transport is not
// `"connected"`, rather than being queued or silently dropped.

export type ExternalProviderName = "claude" | "codex" | "antigravity";

export interface RuntimePolicyLike {
  readonly [key: string]: unknown;
}

export type ExternalSessionStatus = "open" | "closed";

export interface ExternalSessionSnapshot {
  readonly threadId: string;
  readonly provider: ExternalProviderName;
  readonly providerThreadId: string | null;
  readonly status: ExternalSessionStatus;
  readonly activeTurnId: string | null;
  readonly parentThreadId?: string;
  readonly title?: string;
  readonly pendingRequestIds: readonly string[];
  readonly backgroundJobIds: readonly string[];
  readonly startedAt: number;
  readonly closedAt: number | null;
}

export interface StartBridgeSessionParams {
  readonly threadId: string;
  readonly provider: ExternalProviderName | string;
  readonly policy?: RuntimePolicyLike;
  readonly model?: string | null;
  readonly providerThreadId?: string;
  readonly parentThreadId?: string;
  readonly title?: string;
}

export interface SendBridgeTurnParams {
  readonly threadId: string;
  readonly turnId: string;
  readonly input: unknown;
  readonly policy?: RuntimePolicyLike;
  readonly model?: string | null;
}

export interface StopBridgeSessionOptions {
  readonly reason?: string;
  readonly at?: number;
}

export interface RespondBridgeApprovalParams {
  readonly threadId: string;
  readonly requestId: string | number;
  readonly decision?: string;
  readonly optionId?: string;
  readonly input?: unknown;
  readonly result?: unknown;
  readonly at?: number;
}

export interface BridgeApprovalResolution {
  readonly threadId: string;
  readonly requestId: string;
  readonly decision: string;
}

/** Legacy `pinkie.engines.status` shape (read-only compat fallback). */
export interface LegacyEngineAvailability {
  readonly enabled: boolean;
  readonly running?: boolean;
}

export type BridgeConnectionState = "disconnected" | "connecting" | "connected" | "reconnecting";

export interface BridgeRpc {
  request(method: string, params?: Readonly<Record<string, unknown>>): Promise<unknown>;
}

export interface AgentsBridgeClientPorts {
  readonly rpc: BridgeRpc;
  /** Current transport connection; write ops reject while this is not "connected". */
  getConnectionState(): BridgeConnectionState;
}

export class BridgeRequestError extends Error {
  readonly code?: string;
  constructor(message: string, code?: string) {
    super(message);
    this.name = "BridgeRequestError";
    this.code = code;
  }
}

const DISCONNECTED_WRITE_REASON = "网关未连接，暂不可执行该操作";

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function asStringOrNull(value: unknown): string | null {
  return typeof value === "string" ? value : null;
}

function asFiniteNumberOr(value: unknown, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

function asStringArray(value: unknown): readonly string[] {
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === "string")
    : [];
}

function isExternalProviderName(value: unknown): value is ExternalProviderName {
  return value === "claude" || value === "codex" || value === "antigravity";
}

/** Parses an `ExternalSessionSnapshot`; returns `null` for any shape it cannot trust. */
export function parseSessionSnapshot(raw: unknown): ExternalSessionSnapshot | null {
  if (!isPlainRecord(raw)) {
    return null;
  }
  const { threadId, provider } = raw;
  if (
    typeof threadId !== "string" || !threadId || !isExternalProviderName(provider) ||
    (raw.status !== "open" && raw.status !== "closed") ||
    !Array.isArray(raw.pendingRequestIds) ||
    !raw.pendingRequestIds.every((id) => typeof id === "string")
  ) {
    return null;
  }
  return {
    threadId,
    provider,
    providerThreadId: asStringOrNull(raw.providerThreadId),
    status: raw.status,
    activeTurnId: asStringOrNull(raw.activeTurnId),
    ...(typeof raw.parentThreadId === "string" ? { parentThreadId: raw.parentThreadId } : {}),
    ...(typeof raw.title === "string" ? { title: raw.title } : {}),
    pendingRequestIds: raw.pendingRequestIds,
    backgroundJobIds: asStringArray(raw.backgroundJobIds),
    startedAt: asFiniteNumberOr(raw.startedAt, 0),
    closedAt: typeof raw.closedAt === "number" ? raw.closedAt : null,
  };
}

function parseApprovalResolution(raw: unknown): BridgeApprovalResolution | null {
  if (!isPlainRecord(raw)) {
    return null;
  }
  const { threadId, requestId, decision } = raw;
  if (typeof threadId !== "string" || typeof requestId !== "string" || typeof decision !== "string") {
    return null;
  }
  return { threadId, requestId, decision };
}

function parseLegacyAvailability(raw: unknown): LegacyEngineAvailability | null {
  if (!isPlainRecord(raw) || typeof raw.enabled !== "boolean") {
    return null;
  }
  return {
    enabled: raw.enabled,
    ...(typeof raw.running === "boolean" ? { running: raw.running } : {}),
  };
}

function toBridgeError(error: unknown): BridgeRequestError {
  if (error instanceof BridgeRequestError) {
    return error;
  }
  if (error instanceof Error) {
    return new BridgeRequestError(error.message);
  }
  return new BridgeRequestError(String(error));
}

/**
 * Strongly typed client for `agents.bridge.*`. Every write method
 * (start/sendTurn/stop/respondApproval) throws a {@link BridgeRequestError}
 * carrying a Chinese-language reason, without touching the transport at
 * all, whenever `ports.getConnectionState()` is not `"connected"`.
 */
export class AgentsBridgeClient {
  constructor(private readonly ports: AgentsBridgeClientPorts) {}

  private assertWritable(): void {
    if (this.ports.getConnectionState() !== "connected") {
      throw new BridgeRequestError(DISCONNECTED_WRITE_REASON, "DISCONNECTED");
    }
  }

  async start(params: StartBridgeSessionParams): Promise<ExternalSessionSnapshot> {
    this.assertWritable();
    try {
      const raw = await this.ports.rpc.request("agents.bridge.start", { ...params });
      const session = isPlainRecord(raw) ? parseSessionSnapshot(raw.session) : null;
      if (!session || session.threadId !== params.threadId) {
        throw new BridgeRequestError("agents.bridge.start 返回了无法解析的会话快照");
      }
      return session;
    } catch (error) {
      throw toBridgeError(error);
    }
  }

  async sendTurn(params: SendBridgeTurnParams): Promise<unknown> {
    this.assertWritable();
    try {
      const raw = await this.ports.rpc.request("agents.bridge.sendTurn", { ...params });
      return isPlainRecord(raw) ? raw.result : undefined;
    } catch (error) {
      throw toBridgeError(error);
    }
  }

  async stop(
    threadId: string,
    options?: StopBridgeSessionOptions,
  ): Promise<ExternalSessionSnapshot> {
    this.assertWritable();
    try {
      const raw = await this.ports.rpc.request("agents.bridge.stop", { threadId, ...options });
      const session = isPlainRecord(raw) ? parseSessionSnapshot(raw.session) : null;
      if (!session || session.threadId !== threadId) {
        throw new BridgeRequestError("agents.bridge.stop 返回了无法解析的会话快照");
      }
      return session;
    } catch (error) {
      throw toBridgeError(error);
    }
  }

  async respondApproval(params: RespondBridgeApprovalParams): Promise<BridgeApprovalResolution> {
    this.assertWritable();
    try {
      const raw = await this.ports.rpc.request("agents.bridge.respondApproval", { ...params });
      const resolution = isPlainRecord(raw) ? parseApprovalResolution(raw.resolution) : null;
      if (!resolution || resolution.threadId !== params.threadId || resolution.requestId !== String(params.requestId)) {
        throw new BridgeRequestError("agents.bridge.respondApproval 返回了无法解析的结果");
      }
      return resolution;
    } catch (error) {
      throw toBridgeError(error);
    }
  }

  /** Read-only: attempted regardless of connection state; the transport itself may still reject it. */
  async getSession(threadId: string): Promise<ExternalSessionSnapshot | null> {
    try {
      const raw = await this.ports.rpc.request("agents.bridge.getSession", { threadId });
      if (isPlainRecord(raw) && raw.session === null) {
        return null;
      }
      const session = isPlainRecord(raw) ? parseSessionSnapshot(raw.session) : null;
      if (!session || session.threadId !== threadId) {
        throw new BridgeRequestError("agents.bridge.getSession 返回了无法解析或不匹配的会话快照");
      }
      return session;
    } catch (error) {
      throw toBridgeError(error);
    }
  }

  /** Read-only: attempted regardless of connection state; the transport itself may still reject it. */
  async listSessions(): Promise<readonly ExternalSessionSnapshot[]> {
    try {
      const raw = await this.ports.rpc.request("agents.bridge.listSessions");
      if (!isPlainRecord(raw) || !Array.isArray(raw.sessions)) {
        throw new BridgeRequestError("agents.bridge.listSessions 返回了无法解析的会话列表");
      }
      const parsed: ExternalSessionSnapshot[] = [];
      for (const item of raw.sessions) {
        const session = parseSessionSnapshot(item);
        if (!session) {
          throw new BridgeRequestError("agents.bridge.listSessions 返回了无法解析的会话快照");
        }
        parsed.push(session);
      }
      return parsed;
    } catch (error) {
      throw toBridgeError(error);
    }
  }

  /**
   * Compat fallback for gateways that have not yet rolled out
   * `agents.bridge.*`: reads the legacy `pinkie.engines.status` read-only
   * availability flag. Never used for write operations. Returns `null`
   * (never throws) on any transport failure or unexpected shape, so callers
   * can treat "unknown" and "unavailable" the same way.
   */
  async getLegacyAvailability(): Promise<LegacyEngineAvailability | null> {
    try {
      const raw = await this.ports.rpc.request("pinkie.engines.status");
      return parseLegacyAvailability(raw);
    } catch {
      return null;
    }
  }
}
