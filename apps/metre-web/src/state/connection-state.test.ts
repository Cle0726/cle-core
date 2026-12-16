import { describe, expect, it } from "vitest";
import {
  canManualRetry,
  deriveConnectionModel,
  goOffline,
  goOnline,
  INITIAL_CONNECTION_MODEL,
  isBannerVisible,
  projectVoicePartsForDisconnect,
  secondsUntilRetry,
  startReconnecting,
  writeGuard,
  type ConnectionModel,
  type VoicePart,
} from "./connection-state.js";

describe("connection recovery projection", () => {
  it.each(["connecting", "reconnecting"] as const)(
    "shows recovery when an offline gateway enters %s",
    (gatewayState) => {
      let step = deriveConnectionModel(INITIAL_CONNECTION_MODEL, "connected", false);
      step = deriveConnectionModel(step.model, "disconnected", step.hasEverConnected);
      expect(step.model.status).toBe("offline");
      step = deriveConnectionModel(step.model, gatewayState, step.hasEverConnected);
      expect(step.model).toEqual({ status: "reconnecting", attempt: 1, nextRetryAt: null });
      expect(writeGuard(step.model.status).reason).toBe("网关重连中，暂不可写");
      step = deriveConnectionModel(step.model, "connected", step.hasEverConnected);
      expect(step.model.status).toBe("online");
    },
  );

  it("keeps initial connect quiet and preserves an existing retry countdown", () => {
    expect(deriveConnectionModel(INITIAL_CONNECTION_MODEL, "connecting", false)).toEqual({
      model: INITIAL_CONNECTION_MODEL,
      hasEverConnected: false,
    });
    const pending = startReconnecting(3, 12345);
    expect(deriveConnectionModel(pending, "reconnecting", true).model).toBe(pending);
  });
});

describe("isBannerVisible", () => {
  it("is hidden while online", () => {
    expect(isBannerVisible(INITIAL_CONNECTION_MODEL)).toBe(false);
  });

  it("is visible while reconnecting", () => {
    expect(isBannerVisible(startReconnecting(1, null))).toBe(true);
  });

  it("is visible while offline", () => {
    expect(isBannerVisible(goOffline(INITIAL_CONNECTION_MODEL))).toBe(true);
  });
});

describe("goOffline", () => {
  it("transitions from online to offline with no pending retry", () => {
    const model = goOffline(INITIAL_CONNECTION_MODEL);
    expect(model).toEqual({ status: "offline", attempt: 0, nextRetryAt: null });
  });

  it("transitions from reconnecting to offline, clearing attempt/nextRetryAt", () => {
    const reconnecting = startReconnecting(3, 1_000);
    const model = goOffline(reconnecting);
    expect(model).toEqual({ status: "offline", attempt: 0, nextRetryAt: null });
  });

  it("is idempotent when already offline", () => {
    const offline = goOffline(INITIAL_CONNECTION_MODEL);
    expect(goOffline(offline)).toEqual(offline);
  });
});

describe("startReconnecting", () => {
  it("builds a reconnecting model with the given attempt and retry time", () => {
    expect(startReconnecting(2, 5_000)).toEqual({ status: "reconnecting", attempt: 2, nextRetryAt: 5_000 });
  });

  it("allows a null nextRetryAt (no automatic retry scheduled)", () => {
    expect(startReconnecting(1, null)).toEqual({ status: "reconnecting", attempt: 1, nextRetryAt: null });
  });

  it("rejects attempt < 1", () => {
    expect(() => startReconnecting(0, null)).toThrow();
    expect(() => startReconnecting(-1, null)).toThrow();
  });
});

describe("goOnline", () => {
  it("resets to the initial online model", () => {
    expect(goOnline()).toEqual(INITIAL_CONNECTION_MODEL);
  });

  it("returns a fresh object each call (no shared mutable state)", () => {
    expect(goOnline()).not.toBe(goOnline());
  });
});

describe("canManualRetry", () => {
  it("is false while online", () => {
    expect(canManualRetry(INITIAL_CONNECTION_MODEL)).toBe(false);
  });

  it("is true while reconnecting", () => {
    expect(canManualRetry(startReconnecting(1, null))).toBe(true);
  });

  it("is true while offline", () => {
    expect(canManualRetry(goOffline(INITIAL_CONNECTION_MODEL))).toBe(true);
  });
});

describe("secondsUntilRetry", () => {
  it("returns null when no retry is scheduled", () => {
    expect(secondsUntilRetry(startReconnecting(1, null), 0)).toBeNull();
    expect(secondsUntilRetry(goOffline(INITIAL_CONNECTION_MODEL), 0)).toBeNull();
  });

  it("rounds up remaining whole seconds", () => {
    const model = startReconnecting(1, 10_500);
    expect(secondsUntilRetry(model, 9_000)).toBe(2);
  });

  it("clamps to zero once the retry time has passed", () => {
    const model = startReconnecting(1, 1_000);
    expect(secondsUntilRetry(model, 5_000)).toBe(0);
  });

  it("returns zero exactly at the retry instant", () => {
    const model = startReconnecting(1, 2_000);
    expect(secondsUntilRetry(model, 2_000)).toBe(0);
  });
});

describe("projectVoicePartsForDisconnect", () => {
  const parts: readonly VoicePart[] = [
    { id: "soprano", label: "高音", playback: "idle" },
    { id: "alto", label: "中音", playback: "idle" },
  ];

  it("marks nothing while online, even if the snapshot has entries", () => {
    const view = projectVoicePartsForDisconnect(parts, "online", new Set(["soprano"]));
    expect(view.every((part) => part.wasPlayingBeforeDisconnect === false)).toBe(true);
  });

  it("marks only the parts present in the disconnect snapshot while reconnecting", () => {
    const view = projectVoicePartsForDisconnect(parts, "reconnecting", new Set(["soprano"]));
    expect(view.find((part) => part.id === "soprano")?.wasPlayingBeforeDisconnect).toBe(true);
    expect(view.find((part) => part.id === "alto")?.wasPlayingBeforeDisconnect).toBe(false);
  });

  it("keeps the marker through offline too, not just reconnecting", () => {
    const view = projectVoicePartsForDisconnect(parts, "offline", new Set(["alto"]));
    expect(view.find((part) => part.id === "alto")?.wasPlayingBeforeDisconnect).toBe(true);
  });

  it("marks nothing when the snapshot is empty", () => {
    const view = projectVoicePartsForDisconnect(parts, "offline", new Set());
    expect(view.every((part) => part.wasPlayingBeforeDisconnect === false)).toBe(true);
  });

  it("preserves part identity and other fields", () => {
    const view = projectVoicePartsForDisconnect(parts, "offline", new Set());
    expect(view).toEqual([
      { id: "soprano", label: "高音", playback: "idle", wasPlayingBeforeDisconnect: false },
      { id: "alto", label: "中音", playback: "idle", wasPlayingBeforeDisconnect: false },
    ]);
  });
});

describe("writeGuard", () => {
  it("allows writes while online, with no reason", () => {
    expect(writeGuard("online")).toEqual({ disabled: false, reason: null });
  });

  it("disables writes while reconnecting, with a Chinese reason", () => {
    const result = writeGuard("reconnecting");
    expect(result.disabled).toBe(true);
    expect(result.reason).toBe("网关重连中，暂不可写");
  });

  it("disables writes while offline, with a distinct Chinese reason", () => {
    const result = writeGuard("offline");
    expect(result.disabled).toBe(true);
    expect(result.reason).toBe("网关已断线，暂不可写");
  });

  it("reconnecting and offline reasons differ from each other", () => {
    expect(writeGuard("reconnecting").reason).not.toBe(writeGuard("offline").reason);
  });
});

describe("model shape sanity", () => {
  it("INITIAL_CONNECTION_MODEL is online with no attempt or retry", () => {
    const model: ConnectionModel = INITIAL_CONNECTION_MODEL;
    expect(model.status).toBe("online");
    expect(model.attempt).toBe(0);
    expect(model.nextRetryAt).toBeNull();
  });
});
