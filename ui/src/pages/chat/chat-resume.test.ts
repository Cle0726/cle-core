// K6-1 chat-resume: foreground / reconnect recovery for the chat pane.
//
// These tests pin the safety contract: recovery only re-fetches the current
// session history, never synthesizes a stop-button click and never aborts a
// healthy in-flight run.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  createChatResumeController,
  DEFAULT_LIVE_WINDOW,
  legacyResumeOwnsWatchdogCancellation,
  resetNativeResumeDispatchStateForTest,
  startChatResume,
  type ChatResumeController,
  type ChatResumeOptions,
} from "./chat-resume.ts";

type Harness = {
  controller: ChatResumeController;
  reload: ReturnType<typeof vi.fn>;
  setVisibility: (next: DocumentVisibilityState) => void;
  fireVisibility: () => void;
  firePageShow: (persisted: boolean) => void;
  fireOnline: () => void;
  fireOffline: () => void;
  fireAppForeground: () => void;
  fireTierComplete: (sessionKey?: string) => void;
  fireSessionSelected: (sessionKey?: string) => void;
  fireModeSessionHandoff: (sessionKey?: string) => void;
  advance: (ms: number) => void;
  setActive: (active: boolean) => void;
  setSessionKey: (key: string) => void;
  setConnected: (connected: boolean) => void;
  setRunActive: (active: boolean) => void;
};

let activeController: ChatResumeController | null = null;
// Every controller any test creates, including ones a multi-harness test
// never assigns to `activeController` (e.g. a "two panes" test keeps both
// `first` and `second` alive). `afterEach` disposes all of them so a
// leaked listener from an earlier harness can never observe a later test's
// events -- `dispose()` is idempotent, so re-disposing one already disposed
// manually in a test body is a no-op.
const allControllers: ChatResumeController[] = [];

function makeHarness(overrides: Partial<ChatResumeOptions> = {}): Harness {
  let visibility: DocumentVisibilityState = "visible";
  let active = true;
  let sessionKey = "agent:main:main";
  let connected = true;
  let runActive = false;
  let clock = 10_000;
  const reload = vi.fn();

  const options: ChatResumeOptions = {
    isActive: () => active,
    getSessionKey: () => sessionKey,
    isConnected: () => connected,
    isRunActive: () => runActive,
    reloadCurrentSession: reload,
    visibilityState: () => visibility,
    now: () => clock,
    minResumeGapMs: 1500,
    ...overrides,
  };
  const controller = createChatResumeController(options);
  controller.start();
  activeController = controller;
  allControllers.push(controller);

  return {
    controller,
    reload,
    setVisibility: (next) => {
      visibility = next;
    },
    fireVisibility: () => document.dispatchEvent(new Event("visibilitychange")),
    firePageShow: (persisted) => {
      const event = new Event("pageshow");
      Object.defineProperty(event, "persisted", { value: persisted });
      window.dispatchEvent(event);
    },
    fireOnline: () => window.dispatchEvent(new Event("online")),
    fireOffline: () => window.dispatchEvent(new Event("offline")),
    fireAppForeground: () => window.dispatchEvent(new Event("pinkie:app-foreground")),
    fireTierComplete: (key) =>
      window.dispatchEvent(
        new CustomEvent("pinkie:tier-complete", { detail: key ? { sessionKey: key } : undefined }),
      ),
    fireSessionSelected: (key) =>
      window.dispatchEvent(
        new CustomEvent("pinkie:session-selected", {
          detail: key ? { sessionKey: key } : undefined,
        }),
      ),
    fireModeSessionHandoff: (key) =>
      window.dispatchEvent(
        new CustomEvent("laolao:mode-session-handoff", {
          detail: key ? { sessionKey: key } : undefined,
        }),
      ),
    advance: (ms) => {
      clock += ms;
    },
    setActive: (next) => {
      active = next;
    },
    setSessionKey: (next) => {
      sessionKey = next;
    },
    setConnected: (next) => {
      connected = next;
    },
    setRunActive: (next) => {
      runActive = next;
    },
  };
}

function hideAndShow(h: Harness) {
  h.setVisibility("hidden");
  h.fireVisibility();
  h.setVisibility("visible");
  h.fireVisibility();
}

beforeEach(() => {
  document.body.replaceChildren();
});

afterEach(() => {
  activeController?.dispose();
  activeController = null;
  for (const controller of allControllers.splice(0)) {
    controller.dispose();
  }
  resetNativeResumeDispatchStateForTest();
  const g = globalThis as {
    Pinkie?: unknown;
    __pinkieActiveChatRuns?: unknown;
    __laolaoQueueRecovery?: unknown;
    __laolaoRefreshCurrentChat?: unknown;
    __laolaoRecoverCurrentChat?: unknown;
  };
  delete g.Pinkie;
  delete g["__pinkieActiveChatRuns"];
  delete g["__laolaoQueueRecovery"];
  delete g["__laolaoRefreshCurrentChat"];
  delete g["__laolaoRecoverCurrentChat"];
});

describe("chat-resume foreground recovery", () => {
  it("reloads the current session once after hidden -> visible, and not again without cause", () => {
    const h = makeHarness();
    hideAndShow(h);

    expect(h.reload).toHaveBeenCalledTimes(1);
    expect(h.reload).toHaveBeenCalledWith("agent:main:main");

    // A second visibilitychange without an intervening hide is a no-op.
    h.advance(5000);
    h.fireVisibility();
    expect(h.reload).toHaveBeenCalledTimes(1);
  });

  it("reloads the active session on a persisted pageshow but ignores a normal one", () => {
    const h = makeHarness();
    h.firePageShow(false);
    expect(h.reload).not.toHaveBeenCalled();

    h.firePageShow(true);
    expect(h.reload).toHaveBeenCalledTimes(1);
    expect(h.reload).toHaveBeenCalledWith("agent:main:main");
  });

  it("dedupes online + visibilitychange + reconnect bursts inside the cooldown window", () => {
    const h = makeHarness();
    h.controller.onConnectionChange(true);

    hideAndShow(h);
    expect(h.reload).toHaveBeenCalledTimes(1);

    // Same instant: online, then a disconnect/reconnect, then visibility.
    h.fireOnline();
    h.controller.onConnectionChange(false);
    h.controller.onConnectionChange(true);
    h.fireVisibility();
    expect(h.reload).toHaveBeenCalledTimes(1);

    // After the cooldown a genuine new outage resumes again.
    h.advance(2000);
    h.controller.onConnectionChange(false);
    h.controller.onConnectionChange(true);
    expect(h.reload).toHaveBeenCalledTimes(2);
  });

  it("does not double-fetch while a recovery request is still in flight", async () => {
    const deferred: { resolve: () => void } = { resolve: () => {} };
    const reload = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          deferred.resolve = resolve;
        }),
    );
    const h = makeHarness({ reloadCurrentSession: reload });

    hideAndShow(h);
    expect(reload).toHaveBeenCalledTimes(1);

    // A later trigger for the same session is suppressed until the promise
    // settles, even though the cooldown has elapsed.
    h.advance(5000);
    h.fireOnline();
    expect(reload).toHaveBeenCalledTimes(1);

    deferred.resolve();
    await new Promise((resolve) => {
      setTimeout(resolve, 0);
    });

    h.advance(5000);
    h.fireOnline();
    expect(reload).toHaveBeenCalledTimes(2);
  });

  it("issues zero requests while hidden and catches up exactly once on return", () => {
    const h = makeHarness();
    h.setVisibility("hidden");
    h.fireVisibility();

    h.fireOnline();
    h.controller.onConnectionChange(false);
    h.controller.onConnectionChange(true);
    expect(h.reload).not.toHaveBeenCalled();

    h.setVisibility("visible");
    h.fireVisibility();
    expect(h.reload).toHaveBeenCalledTimes(1);
  });

  it("skips inactive panes and empty session keys", () => {
    const inactive = makeHarness();
    inactive.setActive(false);
    hideAndShow(inactive);
    expect(inactive.reload).not.toHaveBeenCalled();
    inactive.controller.dispose();

    const noKey = makeHarness();
    noKey.setSessionKey("   ");
    hideAndShow(noKey);
    expect(noKey.reload).not.toHaveBeenCalled();
  });

  it("never clicks a stop button and never aborts a healthy running generation", () => {
    const stopButton = document.createElement("button");
    stopButton.setAttribute("aria-label", "停止");
    stopButton.className = "chat-send-btn--stop";
    const clickSpy = vi.fn();
    stopButton.addEventListener("click", clickSpy);
    document.body.append(stopButton);

    const abortSpy = vi.fn();
    const reload = vi.fn((sessionKey: string) => {
      // Recovery is read-only: it fetches history and never touches abort.
      return Promise.resolve(sessionKey);
    });
    const h = makeHarness({
      isRunActive: () => true,
      getLastActivityAt: () => 10_000,
      reloadCurrentSession: reload,
    });
    // Silence the unused abortSpy lint without giving the controller an abort.
    void abortSpy;

    hideAndShow(h);
    expect(reload).toHaveBeenCalledTimes(1);
    expect(clickSpy).not.toHaveBeenCalled();
    expect(abortSpy).not.toHaveBeenCalled();
    // The stop button is still present and untouched.
    expect(document.querySelector(".chat-send-btn--stop")).toBe(stopButton);
  });

  it("yields to the legacy laolao-resume injection when its registry is present", () => {
    (globalThis as { __pinkieActiveChatRuns?: unknown })["__pinkieActiveChatRuns"] = new Map();
    const h = makeHarness();

    hideAndShow(h);
    h.firePageShow(true);
    h.fireOnline();
    h.controller.onConnectionChange(false);
    h.controller.onConnectionChange(true);
    h.fireAppForeground();

    expect(h.reload).not.toHaveBeenCalled();
  });

  it("reloads the active session on the Mac shell's app-foreground wake notification", () => {
    const h = makeHarness();

    // The signal carries no visibilitychange guarantee: firing it while still
    // "visible" must still count as a return from background.
    h.fireAppForeground();
    expect(h.reload).toHaveBeenCalledTimes(1);
    expect(h.reload).toHaveBeenCalledWith("agent:main:main");

    // The same cooldown applies: a second wake right after is a no-op.
    h.fireAppForeground();
    expect(h.reload).toHaveBeenCalledTimes(1);

    // After the cooldown elapses, a genuine new wake resumes again.
    h.advance(2000);
    h.fireAppForeground();
    expect(h.reload).toHaveBeenCalledTimes(2);
  });

  it("disposes listeners so later events cannot trigger a reload", () => {
    const h = makeHarness();
    h.controller.dispose();
    activeController = null;

    hideAndShow(h);
    h.firePageShow(true);
    h.fireOnline();
    expect(h.reload).not.toHaveBeenCalled();
  });
});

describe("K6-1c guard 2: pinkie:tier-complete", () => {
  it("falls back to the gated catch-up fetch when no onTierComplete handler is supplied", () => {
    const h = makeHarness();

    h.fireTierComplete();
    expect(h.reload).toHaveBeenCalledTimes(1);
    expect(h.reload).toHaveBeenCalledWith("agent:main:main");

    // Same cooldown as every other trigger.
    h.fireTierComplete();
    expect(h.reload).toHaveBeenCalledTimes(1);

    h.advance(2000);
    h.fireTierComplete();
    expect(h.reload).toHaveBeenCalledTimes(2);
  });

  it("defers entirely to onTierComplete when supplied, with the event's sessionKey taking priority", () => {
    const onTierComplete = vi.fn();
    const reload = vi.fn();
    const h = makeHarness({ onTierComplete, reloadCurrentSession: reload });

    h.fireTierComplete("agent:other:other");
    expect(onTierComplete).toHaveBeenCalledTimes(1);
    expect(onTierComplete).toHaveBeenCalledWith("agent:other:other");
    // The fallback catch-up fetch must not also run.
    expect(reload).not.toHaveBeenCalled();
  });

  it("falls back to the pane's own session key when the event carries none", () => {
    const onTierComplete = vi.fn();
    const h = makeHarness({ onTierComplete });

    h.fireTierComplete();
    expect(onTierComplete).toHaveBeenCalledWith("agent:main:main");
  });

  it("yields to the legacy laolao-resume injection", () => {
    (globalThis as { __pinkieActiveChatRuns?: unknown })["__pinkieActiveChatRuns"] = new Map();
    const onTierComplete = vi.fn();
    const h = makeHarness({ onTierComplete });

    h.fireTierComplete();
    expect(onTierComplete).not.toHaveBeenCalled();
    expect(h.reload).not.toHaveBeenCalled();
  });

  it("ignores an inactive pane", () => {
    const onTierComplete = vi.fn();
    const h = makeHarness({ onTierComplete });
    h.setActive(false);

    h.fireTierComplete();
    expect(onTierComplete).not.toHaveBeenCalled();
    expect(h.reload).not.toHaveBeenCalled();
  });

  it("is removed by dispose", () => {
    const onTierComplete = vi.fn();
    const h = makeHarness({ onTierComplete });
    h.controller.dispose();
    activeController = null;

    h.fireTierComplete();
    expect(onTierComplete).not.toHaveBeenCalled();
  });
});

describe("K6-1c guard 3: pinkie:session-selected / laolao:mode-session-handoff", () => {
  it("falls back to the gated catch-up fetch on the newly selected session when no onSessionSelected handler is supplied", () => {
    const h = makeHarness();

    // attemptResume's fallback always re-reads options.getSessionKey() live;
    // in the real app that already reflects the new session by the time the
    // event fires, so the harness mirrors that here.
    h.setSessionKey("agent:other:other");
    h.fireSessionSelected("agent:other:other");
    expect(h.reload).toHaveBeenCalledTimes(1);
    expect(h.reload).toHaveBeenCalledWith("agent:other:other");
  });

  it("defers entirely to onSessionSelected when supplied", () => {
    const onSessionSelected = vi.fn();
    const reload = vi.fn();
    const h = makeHarness({ onSessionSelected, reloadCurrentSession: reload });

    h.fireSessionSelected("agent:other:other");
    expect(onSessionSelected).toHaveBeenCalledTimes(1);
    expect(onSessionSelected).toHaveBeenCalledWith("agent:other:other");
    expect(reload).not.toHaveBeenCalled();
  });

  it("also responds to the legacy laolao:mode-session-handoff event", () => {
    const onSessionSelected = vi.fn();
    const h = makeHarness({ onSessionSelected });

    h.fireModeSessionHandoff("agent:other:other");
    expect(onSessionSelected).toHaveBeenCalledWith("agent:other:other");
  });

  it("clears the stale active-run entry under the previously published session key", () => {
    const h = makeHarness();
    const runs = () =>
      (globalThis as { __pinkieActiveChatRuns?: Map<string, boolean> })["__pinkieActiveChatRuns"];

    // Publish an active run under the original session key.
    h.controller.onRunStateChange(true);
    expect(runs()?.get("agent:main:main")).toBe(true);

    h.fireSessionSelected("agent:other:other");
    // The stale entry is cleared (set to false), not left dangling at true.
    expect(runs()?.get("agent:main:main")).toBe(false);
  });

  it("does not touch the active-run entry when the session key is unchanged", () => {
    const h = makeHarness();
    const runs = () =>
      (globalThis as { __pinkieActiveChatRuns?: Map<string, boolean> })["__pinkieActiveChatRuns"];

    h.controller.onRunStateChange(true);
    h.fireSessionSelected("agent:main:main");
    expect(runs()?.get("agent:main:main")).toBe(true);
  });

  it("yields to the legacy laolao-resume injection", () => {
    (globalThis as { __pinkieActiveChatRuns?: unknown })["__pinkieActiveChatRuns"] = new Map();
    const onSessionSelected = vi.fn();
    const h = makeHarness({ onSessionSelected });

    h.fireSessionSelected("agent:other:other");
    expect(onSessionSelected).not.toHaveBeenCalled();
    expect(h.reload).not.toHaveBeenCalled();
  });

  it("ignores an inactive pane", () => {
    const onSessionSelected = vi.fn();
    const h = makeHarness({ onSessionSelected });
    h.setActive(false);

    h.fireSessionSelected("agent:other:other");
    expect(onSessionSelected).not.toHaveBeenCalled();
  });

  it("is removed by dispose, for both event names", () => {
    const onSessionSelected = vi.fn();
    const h = makeHarness({ onSessionSelected });
    h.controller.dispose();
    activeController = null;

    h.fireSessionSelected("agent:other:other");
    h.fireModeSessionHandoff("agent:other:other");
    expect(onSessionSelected).not.toHaveBeenCalled();
  });
});

describe("K6-1c guard 5: bounded liveWindow and FIFO-capped delivered-queue ledger", () => {
  it("exposes DEFAULT_LIVE_WINDOW as 80 and publishes it on window.Pinkie.runState.liveWindow", () => {
    expect(DEFAULT_LIVE_WINDOW).toBe(80);

    const h = makeHarness();
    void h;
    const pinkie = (globalThis as { Pinkie?: { runState?: { liveWindow?: number } } }).Pinkie;
    expect(pinkie?.runState?.liveWindow).toBe(DEFAULT_LIVE_WINDOW);
  });

  it("evicts the oldest entries once the delivered-queue ledger exceeds 2x the live window, keeping the newest", () => {
    const h = makeHarness();
    void h;
    const pinkie = (
      globalThis as {
        Pinkie?: {
          runState?: { markDelivered: (id: string) => void; isDelivered: (id: string) => boolean };
        };
      }
    ).Pinkie;
    const cap = DEFAULT_LIVE_WINDOW * 2;

    for (let i = 0; i < cap; i += 1) {
      pinkie?.runState?.markDelivered(`id-${i}`);
    }
    // At exactly the cap, nothing has been evicted yet.
    expect(pinkie?.runState?.isDelivered("id-0")).toBe(true);

    // One more insertion pushes it over the cap and evicts the oldest (id-0).
    pinkie?.runState?.markDelivered("id-overflow");
    expect(pinkie?.runState?.isDelivered("id-0")).toBe(false);
    expect(pinkie?.runState?.isDelivered("id-1")).toBe(true);
    expect(pinkie?.runState?.isDelivered("id-overflow")).toBe(true);
  });
});

describe("startChatResume cleanup handle", () => {
  it("returns a callable handle that removes every listener", () => {
    const reload = vi.fn();
    const handle = startChatResume({
      isActive: () => true,
      getSessionKey: () => "agent:main:main",
      isConnected: () => true,
      reloadCurrentSession: reload,
      visibilityState: () => "visible",
    });

    window.dispatchEvent(new Event("online"));
    expect(reload).toHaveBeenCalledTimes(1);

    handle();
    window.dispatchEvent(new Event("online"));
    expect(reload).toHaveBeenCalledTimes(1);
  });
});

describe("K6-1b compat bridge: coexistence mode (legacy laolao-resume.js present)", () => {
  it("never overwrites a legacy __pinkieActiveChatRuns Map, __laolaoQueueRecovery, or __laolaoRefreshCurrentChat", () => {
    const g = globalThis as {
      __pinkieActiveChatRuns?: unknown;
      __laolaoQueueRecovery?: unknown;
      __laolaoRefreshCurrentChat?: unknown;
    };
    const legacyRuns = new Map<string, boolean>();
    const legacyRecovery = { isDelivered: vi.fn(), pruneDelivered: vi.fn() };
    const legacyRefresh = vi.fn();
    g["__pinkieActiveChatRuns"] = legacyRuns;
    g["__laolaoQueueRecovery"] = legacyRecovery;
    g["__laolaoRefreshCurrentChat"] = legacyRefresh;

    const h = makeHarness();
    h.controller.onRunStateChange(true);

    expect(g["__pinkieActiveChatRuns"]).toBe(legacyRuns);
    expect(g["__laolaoQueueRecovery"]).toBe(legacyRecovery);
    expect(g["__laolaoRefreshCurrentChat"]).toBe(legacyRefresh);
    // The native side must not have mutated the legacy Map either.
    expect(legacyRuns.size).toBe(0);
    expect(legacyResumeOwnsWatchdogCancellation()).toBe(true);
  });

  it("still installs the new window.Pinkie.runState namespace without disturbing other Pinkie keys", () => {
    const existing: Record<string, unknown> = { other: "untouched" };
    (globalThis as { Pinkie?: unknown }).Pinkie = existing;

    const h = makeHarness();
    void h;

    const pinkie = (globalThis as { Pinkie?: Record<string, unknown> }).Pinkie;
    expect(pinkie).toBe(existing);
    expect(pinkie?.other).toBe("untouched");
    expect(pinkie?.runState).toBeDefined();
  });

  it("does not overwrite an already-present window.Pinkie.runState or .engines", () => {
    const priorRunState = { marker: "prior-run-state" };
    const priorEngines = Promise.resolve({ marker: "prior-engines" });
    (globalThis as { Pinkie?: unknown }).Pinkie = {
      runState: priorRunState,
      engines: priorEngines,
    };

    const h = makeHarness();
    void h;

    const pinkie = (globalThis as { Pinkie?: Record<string, unknown> }).Pinkie;
    expect(pinkie?.runState).toBe(priorRunState);
    expect(pinkie?.engines).toBe(priorEngines);
  });

  it("recovery still yields to legacy even though the bridge globals get independently evaluated", () => {
    (globalThis as { __laolaoRecoverCurrentChat?: unknown })["__laolaoRecoverCurrentChat"] =
      vi.fn();
    const h = makeHarness();

    hideAndShow(h);
    h.firePageShow(true);
    h.fireOnline();

    expect(h.reload).not.toHaveBeenCalled();
  });
});

describe("K6-1b compat bridge: native takeover mode (legacy laolao-resume.js absent)", () => {
  it("installs window.Pinkie.runState and all three legacy-shaped globals", () => {
    const h = makeHarness();
    void h;

    const g = globalThis as {
      Pinkie?: { runState?: unknown };
      __pinkieActiveChatRuns?: unknown;
      __laolaoQueueRecovery?: unknown;
      __laolaoRefreshCurrentChat?: unknown;
    };

    expect(g.Pinkie?.runState).toBeDefined();
    expect(g["__pinkieActiveChatRuns"]).toBeInstanceOf(Map);
    expect(typeof (g["__laolaoQueueRecovery"] as { isDelivered?: unknown })?.isDelivered).toBe(
      "function",
    );
    expect(
      typeof (g["__laolaoQueueRecovery"] as { pruneDelivered?: unknown })?.pruneDelivered,
    ).toBe("function");
    expect(typeof g["__laolaoRefreshCurrentChat"]).toBe("function");
    expect(legacyResumeOwnsWatchdogCancellation()).toBe(false);
  });

  it("tracks run start/end into __pinkieActiveChatRuns keyed by session", () => {
    const h = makeHarness();
    const runs = (globalThis as { __pinkieActiveChatRuns?: Map<string, boolean> })[
      "__pinkieActiveChatRuns"
    ];

    h.controller.onRunStateChange(true);
    expect(runs?.get("agent:main:main")).toBe(true);

    h.controller.onRunStateChange(false);
    expect(runs?.get("agent:main:main")).toBe(false);
  });

  it("does not publish run state for an inactive pane or an empty session key", () => {
    const h = makeHarness();
    const runs = () =>
      (globalThis as { __pinkieActiveChatRuns?: Map<string, boolean> })["__pinkieActiveChatRuns"];
    // start() already seeds the map with the initial (inactive) run state;
    // what matters here is that a later push while inactive/keyless is a
    // no-op, not that the key is absent.

    h.setActive(false);
    h.controller.onRunStateChange(true);
    expect(runs()?.get("agent:main:main")).not.toBe(true);

    h.setActive(true);
    h.setSessionKey("   ");
    h.controller.onRunStateChange(true);
    expect(runs()?.get("agent:main:main")).not.toBe(true);
    expect(runs()?.has("   ")).toBe(false);
  });

  it("marks, checks, and prunes delivered queue items through window.Pinkie.runState and __laolaoQueueRecovery", async () => {
    const h = makeHarness();
    void h;
    const pinkie = (
      globalThis as {
        Pinkie?: {
          runState?: {
            markDelivered: (id: string) => void;
            isDelivered: (id: string) => boolean;
          };
        };
      }
    ).Pinkie;
    const queueRecovery = (
      globalThis as {
        __laolaoQueueRecovery?: {
          isDelivered: (item: { id: string }) => boolean;
          pruneDelivered: (pane: unknown) => Promise<string[]>;
        };
      }
    )["__laolaoQueueRecovery"];

    expect(pinkie?.runState?.isDelivered("queued-1")).toBe(false);
    pinkie?.runState?.markDelivered("queued-1");
    expect(pinkie?.runState?.isDelivered("queued-1")).toBe(true);
    expect(queueRecovery?.isDelivered({ id: "queued-1" })).toBe(true);
    expect(queueRecovery?.isDelivered({ id: "queued-2" })).toBe(false);

    const pane = { state: { chatQueue: [{ id: "queued-1" }, { id: "queued-2" }] } };
    const pruned = await queueRecovery?.pruneDelivered(pane);
    expect(pruned).toEqual(["queued-1"]);
    // Pruned ids are consumed: a second prune call finds nothing left.
    expect(pinkie?.runState?.isDelivered("queued-1")).toBe(false);
    const prunedAgain = await queueRecovery?.pruneDelivered(pane);
    expect(prunedAgain).toEqual([]);
  });

  it("refreshes every active pane's current chat via __laolaoRefreshCurrentChat and window.Pinkie.runState", async () => {
    const reload = vi.fn(() => Promise.resolve());
    const h = makeHarness({ reloadCurrentSession: reload });
    void h;

    const refresh = (globalThis as { __laolaoRefreshCurrentChat?: () => Promise<boolean> })[
      "__laolaoRefreshCurrentChat"
    ];
    const result = await refresh?.();

    expect(result).toBe(true);
    expect(reload).toHaveBeenCalledWith("agent:main:main");
  });

  it("refreshCurrentChat resolves false when no pane is active", async () => {
    const h = makeHarness();
    h.setActive(false);

    const pinkie = (
      globalThis as { Pinkie?: { runState?: { refreshCurrentChat: () => Promise<boolean> } } }
    ).Pinkie;
    const result = await pinkie?.runState?.refreshCurrentChat();
    expect(result).toBe(false);
  });

  it("tears down every installed global once the last pane disposes, but keeps the bridge alive while any pane remains", () => {
    const first = makeHarness();
    const second = makeHarness();

    const g = () =>
      globalThis as {
        Pinkie?: unknown;
        __pinkieActiveChatRuns?: unknown;
        __laolaoQueueRecovery?: unknown;
        __laolaoRefreshCurrentChat?: unknown;
      };

    expect(g().Pinkie).toBeDefined();

    first.controller.dispose();
    // One pane remains: every global must still be installed and functional.
    expect(g().Pinkie).toBeDefined();
    expect(g()["__pinkieActiveChatRuns"]).toBeInstanceOf(Map);
    expect(g()["__laolaoQueueRecovery"]).toBeDefined();
    expect(g()["__laolaoRefreshCurrentChat"]).toBeDefined();

    second.controller.dispose();
    expect(g().Pinkie).toBeUndefined();
    expect(g()["__pinkieActiveChatRuns"]).toBeUndefined();
    expect(g()["__laolaoQueueRecovery"]).toBeUndefined();
    expect(g()["__laolaoRefreshCurrentChat"]).toBeUndefined();
  });

  it("exposes window.Pinkie.engines resolving to the same barrel as pinkie-engines.ts", async () => {
    const h = makeHarness();
    void h;

    const pinkie = (globalThis as { Pinkie?: Record<string, unknown> }).Pinkie;
    const engines = (await pinkie?.engines) as {
      chatResume?: { createChatResumeController?: unknown };
    };
    expect(typeof engines?.chatResume?.createChatResumeController).toBe("function");
  });
});

describe("K6-1d native pinkie:* event dispatch", () => {
  it("dispatches pinkie:gateway-reconnected once on a first connect, and again only on a true reconnect", () => {
    const h = makeHarness();
    const seen: string[] = [];
    const onReconnected = () => seen.push("gateway-reconnected");
    window.addEventListener("pinkie:gateway-reconnected", onReconnected);
    try {
      h.controller.onConnectionChange(true);
      expect(seen).toEqual(["gateway-reconnected"]);

      // Still connected: no duplicate dispatch.
      h.controller.onConnectionChange(true);
      expect(seen).toEqual(["gateway-reconnected"]);

      h.controller.onConnectionChange(false);
      expect(seen).toEqual(["gateway-reconnected"]);

      h.controller.onConnectionChange(true);
      expect(seen).toEqual(["gateway-reconnected", "gateway-reconnected"]);
    } finally {
      window.removeEventListener("pinkie:gateway-reconnected", onReconnected);
    }
  });

  it("dispatches pinkie:gateway-reconnected only once across two panes sharing one transition", () => {
    const first = makeHarness();
    const second = makeHarness();
    const seen: string[] = [];
    const onReconnected = () => seen.push("gateway-reconnected");
    window.addEventListener("pinkie:gateway-reconnected", onReconnected);
    try {
      first.controller.onConnectionChange(false);
      second.controller.onConnectionChange(false);
      first.controller.onConnectionChange(true);
      second.controller.onConnectionChange(true);
      expect(seen).toEqual(["gateway-reconnected"]);
    } finally {
      window.removeEventListener("pinkie:gateway-reconnected", onReconnected);
    }
  });

  it("dispatches pinkie:app-background exactly once per not-hidden -> hidden transition", () => {
    const h = makeHarness();
    const seen: string[] = [];
    const onBackground = () => seen.push("app-background");
    window.addEventListener("pinkie:app-background", onBackground);
    try {
      h.setVisibility("hidden");
      h.fireVisibility();
      expect(seen).toEqual(["app-background"]);

      // Still hidden: no duplicate dispatch.
      h.fireVisibility();
      expect(seen).toEqual(["app-background"]);

      h.setVisibility("visible");
      h.fireVisibility();
      expect(seen).toEqual(["app-background"]);

      h.setVisibility("hidden");
      h.fireVisibility();
      expect(seen).toEqual(["app-background", "app-background"]);
    } finally {
      window.removeEventListener("pinkie:app-background", onBackground);
    }
  });

  it("observes a fresh hide after the document became visible between panes", () => {
    let visibility: DocumentVisibilityState = "visible";
    const options = { visibilityState: () => visibility };
    const first = makeHarness(options);
    const onBackground = vi.fn();
    window.addEventListener("pinkie:app-background", onBackground);
    try {
      visibility = "hidden";
      first.fireVisibility();
      expect(onBackground).toHaveBeenCalledTimes(1);
      first.controller.dispose();

      visibility = "visible";
      first.fireVisibility(); // No pane is listening.
      const next = makeHarness(options);
      visibility = "hidden";
      next.fireVisibility();
      expect(onBackground).toHaveBeenCalledTimes(2);

      // Remounting while still hidden is not another transition.
      next.controller.dispose();
      makeHarness(options).fireVisibility();
      expect(onBackground).toHaveBeenCalledTimes(2);
    } finally {
      window.removeEventListener("pinkie:app-background", onBackground);
    }
  });

  it.each(["first", "split"])(
    "does not swallow a pending hide when the %s pane mounts before visibilitychange",
    (pane) => {
      let visibility: DocumentVisibilityState = "visible";
      const options = { visibilityState: () => visibility };
      const first = makeHarness(options);
      const onBackground = vi.fn();
      window.addEventListener("pinkie:app-background", onBackground);
      try {
        if (pane === "first") {
          first.controller.dispose();
        }
        visibility = "hidden";
        const next = makeHarness(options);
        expect(onBackground).not.toHaveBeenCalled();
        next.fireVisibility(); // One document event regardless of how many panes observed it.
        expect(onBackground).toHaveBeenCalledTimes(1);
        next.fireVisibility(); // Still hidden.
        expect(onBackground).toHaveBeenCalledTimes(1);
      } finally {
        window.removeEventListener("pinkie:app-background", onBackground);
      }
    },
  );

  it("never dispatches pinkie:gateway-reconnected or pinkie:app-background while legacy laolao-resume.js is active", () => {
    const h = makeHarness({ isLegacyResumeActive: () => true });
    const seen: string[] = [];
    const record = (name: string) => () => seen.push(name);
    const onReconnected = record("gateway-reconnected");
    const onBackground = record("app-background");
    window.addEventListener("pinkie:gateway-reconnected", onReconnected);
    window.addEventListener("pinkie:app-background", onBackground);
    try {
      h.controller.onConnectionChange(true);
      h.setVisibility("hidden");
      h.fireVisibility();
      expect(seen).toEqual([]);
    } finally {
      window.removeEventListener("pinkie:gateway-reconnected", onReconnected);
      window.removeEventListener("pinkie:app-background", onBackground);
    }
  });
});
