// Strongly typed gateway RPC and event contracts. Zero `any`, zero third-party
// names, no dependency on internal Control UI modules.

export type JsonValue =
  | null
  | boolean
  | number
  | string
  | JsonValue[]
  | { readonly [key: string]: JsonValue };

export interface ThreadEventEnvelope {
  readonly id?: string;
  readonly sequence: number;
  readonly threadId: string;
  readonly kind: string;
  readonly at?: number;
  readonly payload?: unknown;
  readonly commandId?: string;
  readonly reason?: string;
}

export interface ThreadEventsReplayResult {
  readonly threadId: string;
  readonly mode: "snapshot" | "delta";
  readonly events: readonly ThreadEventEnvelope[];
  readonly lastSequence: number;
  readonly synchronized: true;
}

export interface PendingRequestRecord {
  readonly id: string;
  readonly threadId: string;
  readonly source: "exec_approval" | "session_action_approval" | "user_question";
  readonly state: "pending" | "resolved" | "expired" | "cancelled";
  readonly createdAt: number;
  readonly expiresAt?: number | null;
  readonly payload?: unknown;
  readonly resolvedAt?: number | null;
  readonly resolution?: unknown;
  readonly commandId?: string;
  readonly childThreadId?: string;
  readonly childTitle?: string;
}

export interface BackgroundWorkRecord {
  readonly jobId: string;
  readonly detail?: string;
  readonly startedAt: number;
}

export interface SessionRow {
  readonly unread?: boolean;
  readonly thinkingLevel?: string;
  readonly thinkingDefault?: string;
  readonly thinkingLevels?: readonly { readonly id: string; readonly label: string }[];
  readonly key: string;
  readonly label?: string;
  readonly updatedAt?: number | null;
  readonly spawnedBy?: string;
  readonly parentSessionKey?: string;
  readonly hasActiveRun?: boolean;
  readonly activeRunIds?: readonly string[];
  readonly model?: string;
  readonly modelProvider?: string;
}

export interface SessionsListResult {
  readonly sessions: readonly SessionRow[];
}

export type GatewayEventName = "thread.event" | "sessions.changed" | "tick" | "connect.challenge";

export interface GatewayEventFrame {
  readonly type: "event";
  readonly event: GatewayEventName | (string & {});
  readonly payload?: unknown;
  readonly seq?: number;
}

export interface GatewayRequestFrame {
  readonly type: "req";
  readonly id: string;
  readonly method: string;
  readonly params?: Readonly<Record<string, unknown>>;
}

export interface GatewaySuccessFrame {
  readonly type: "res";
  readonly id: string;
  readonly ok: true;
  readonly payload: unknown;
}

export interface GatewayFailureFrame {
  readonly type: "res";
  readonly id: string;
  readonly ok: false;
  readonly error?: { readonly code?: string; readonly message?: string };
}

export type GatewayResponseFrame = GatewaySuccessFrame | GatewayFailureFrame;

export interface GatewayHelloOk {
  readonly type: "hello-ok";
  readonly protocol: number;
  readonly policy?: { readonly tickIntervalMs?: number };
  readonly auth?: { readonly role?: string; readonly scopes?: readonly string[] };
}

export type GatewayFrame = GatewayEventFrame | GatewayResponseFrame | GatewayHelloOk;

export function isThreadEventEnvelope(candidate: unknown): candidate is ThreadEventEnvelope {
  if (typeof candidate !== "object" || candidate === null) {
    return false;
  }
  const record = candidate as Record<string, unknown>;
  return (
    typeof record.sequence === "number" &&
    Number.isInteger(record.sequence) &&
    record.sequence >= 1 &&
    typeof record.threadId === "string" &&
    record.threadId.length > 0 &&
    typeof record.kind === "string" &&
    record.kind.length > 0
  );
}

export function isSessionRow(candidate: unknown): candidate is SessionRow {
  return (
    typeof candidate === "object" &&
    candidate !== null &&
    typeof (candidate as Record<string, unknown>).key === "string"
  );
}
