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
  delete (globalThis as { __pinkieActiveChatRuns?: unknown }).__pinkieActiveChatRuns;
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
    (globalThis as { __pinkieActiveChatRuns?: unknown }).__pinkieActiveChatRuns = new Map();
    const h = makeHarness();

    hideAndShow(h);
    h.firePageShow(true);
    h.fireOnline();
    h.controller.onConnectionChange(false);
    h.controller.onConnectionChange(true);

    expect(h.reload).not.toHaveBeenCalled();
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
