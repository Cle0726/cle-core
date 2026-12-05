// Pure connection-state projection and transitions for the host's gateway
// reconnect lifecycle (K8-3-FRONTEND-DESIGN.md §5.3 scenario 11
// `mw-offline-recover`): an offline/reconnecting banner, a per-voice-part
// "was playing before disconnect" marker, and a write-guard that disables
// write actions while not connected, with a Chinese user-facing reason.
//
// Zero DOM, zero gateway access, zero third-party brand names. The Lit
// component in `components/offline/metre-offline-banner.ts` renders this
// model and forwards the manual-retry intent as a `CustomEvent`; it holds no
// decision logic of its own so every branch here is unit-testable without a
// DOM environment.

export type ConnectionStatus = "online" | "reconnecting" | "offline";

export interface ConnectionModel {
  readonly status: ConnectionStatus;
  /** 1-based attempt number while reconnecting; 0 when not reconnecting. */
  readonly attempt: number;
  /** Epoch ms of the next automatic retry, or null when none is scheduled. */
  readonly nextRetryAt: number | null;
}

export const INITIAL_CONNECTION_MODEL: ConnectionModel = {
  status: "online",
  attempt: 0,
  nextRetryAt: null,
};

/** The banner is shown for anything other than a fully connected gateway. */
export function isBannerVisible(model: ConnectionModel): boolean {
  return model.status !== "online";
}

/** Drops straight to offline with no pending retry; idempotent if already offline. */
export function goOffline(model: ConnectionModel): ConnectionModel {
  if (model.status === "offline") {
    return model;
  }
  return { status: "offline", attempt: 0, nextRetryAt: null };
}

export function startReconnecting(attempt: number, nextRetryAt: number | null): ConnectionModel {
  if (attempt < 1) {
    throw new Error(`connection-state: attempt must be >= 1, got ${attempt}`);
  }
  return { status: "reconnecting", attempt, nextRetryAt };
}

/** Reconnection succeeded; always resets attempt/nextRetryAt regardless of prior status. */
export function goOnline(): ConnectionModel {
  return { ...INITIAL_CONNECTION_MODEL };
}

/** Manual retry is only meaningful while not already connected. */
export function canManualRetry(model: ConnectionModel): boolean {
  return model.status !== "online";
}

/** Seconds remaining until the next automatic retry, clamped to >= 0; null when none is scheduled. */
export function secondsUntilRetry(model: ConnectionModel, nowMs: number): number | null {
  if (model.nextRetryAt === null) {
    return null;
  }
  return Math.max(0, Math.ceil((model.nextRetryAt - nowMs) / 1000));
}

// --- Voice-part "was playing before disconnect" projection ---

export type VoicePartPlaybackState = "playing" | "idle";

export interface VoicePart {
  readonly id: string;
  readonly label: string;
  readonly playback: VoicePartPlaybackState;
}

export interface VoicePartDisconnectView extends VoicePart {
  /** True while disconnected (or reconnecting) if this part was playing at the moment the gateway dropped. */
  readonly wasPlayingBeforeDisconnect: boolean;
}

/**
 * Projects which voice parts were actively playing at the instant the
 * connection stopped being "online", so the UI can keep showing "断线前在奏"
 * for them through the reconnecting state and clear it once back online.
 * `wasPlayingAtDisconnect` is the set of part ids that were playing in the
 * snapshot taken right before the transition away from "online" (callers own
 * capturing that snapshot; this function is pure and takes no snapshot of
 * its own).
 */
export function projectVoicePartsForDisconnect(
  parts: readonly VoicePart[],
  status: ConnectionStatus,
  wasPlayingAtDisconnect: ReadonlySet<string>,
): readonly VoicePartDisconnectView[] {
  const disconnected = status !== "online";
  return parts.map((part) => ({
    ...part,
    wasPlayingBeforeDisconnect: disconnected && wasPlayingAtDisconnect.has(part.id),
  }));
}

// --- Write guard ---

export interface WriteGuardResult {
  readonly disabled: boolean;
  /** Chinese user-facing reason; null when writes are allowed. */
  readonly reason: string | null;
}

const STATUS_REASON: Readonly<Record<Exclude<ConnectionStatus, "online">, string>> = {
  reconnecting: "网关重连中，暂不可写",
  offline: "网关已断线，暂不可写",
};

/** Every write action (send, edit, approve, etc.) must route through this guard; never gated per-button ad hoc. */
export function writeGuard(status: ConnectionStatus): WriteGuardResult {
  if (status === "online") {
    return { disabled: false, reason: null };
  }
  return { disabled: true, reason: STATUS_REASON[status] };
}
