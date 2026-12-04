// K6-1 chat-resume: foreground / reconnect recovery for the chat pane.
//
// These tests pin the safety contract: recovery only re-fetches the current
// session history, never synthesizes a stop-button click and never aborts a
// healthy in-flight run.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  createChatResumeController,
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
  advance: (ms: number) => void;
  setActive: (active: boolean) => void;
  setSessionKey: (key: string) => void;
  setConnected: (connected: boolean) => void;
  setRunActive: (active: boolean) => void;
};

let activeController: ChatResumeController | null = null;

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
    await new Promise((resolve) => setTimeout(resolve, 0));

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
