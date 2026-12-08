import { afterEach, describe, expect, it, vi, type Mock } from "vitest";
import {
  installDesensitize,
  type DesensitizeBootHandle,
  type DesensitizeBootRoot,
} from "./desensitize-boot.ts";
import type { DraftStorage } from "./desensitize.ts";

const GUARD_KEY = "__pinkieDesensitizeMini";
const BTN_SELECTOR = ".laolao-desensitize-btn";
const STYLE_ID = "laolao-desensitize-css";
const POP_ID = "laolao-desensitize-pop";
const MODE_ATTR = "data-laolao-mode";
const POLL_INTERVAL_MS = 700;

type PollFn = (fn: () => void, ms: number) => unknown;
type ListenerFn = (type: string, listener: EventListenerOrEventListenerObject) => void;

interface Harness {
  root: DesensitizeBootRoot;
  poll: Mock<PollFn>;
  stopPoll: Mock<() => void>;
  addEventListener: Mock<ListenerFn>;
  removeEventListener: Mock<ListenerFn>;
}

const handles: DesensitizeBootHandle[] = [];

function makeStorage(): DraftStorage {
  const data = new Map<string, string>();
  return {
    getItem(key: string): string | null {
      return data.get(key) ?? null;
    },
    setItem(key: string, value: string): void {
      data.set(key, value);
    },
  };
}

function makeHarness(options: { pollHandle?: unknown } = {}): Harness {
  const stopPoll = vi.fn<() => void>();
  const pollHandle = "pollHandle" in options ? options.pollHandle : stopPoll;
  const poll = vi.fn<PollFn>(() => pollHandle);
  const addEventListener = vi.fn<ListenerFn>();
  const removeEventListener = vi.fn<ListenerFn>();
  const root: DesensitizeBootRoot = {
    document,
    location: { search: "" },
    sessionStorage: makeStorage(),
    addEventListener,
    removeEventListener,
    dispatchEvent: () => true,
    Pinkie: { domWatch: { poll } },
  };
  return { root, poll, stopPoll, addEventListener, removeEventListener };
}

function install(root: DesensitizeBootRoot): DesensitizeBootHandle | null {
  const handle = installDesensitize(root);
  if (handle) {
    handles.push(handle);
  }
  return handle;
}

function requireHandle(handle: DesensitizeBootHandle | null): DesensitizeBootHandle {
  if (!handle) {
    throw new Error("expected installDesensitize to return a handle");
  }
  return handle;
}

function setMode(mode: string | null): void {
  if (mode === null) {
    document.documentElement.removeAttribute(MODE_ATTR);
  } else {
    document.documentElement.setAttribute(MODE_ATTR, mode);
  }
}

function mountComposer(): void {
  document.body.innerHTML = [
    '<div class="agent-chat__composer-shell">',
    '  <div class="agent-chat__composer-combobox"><textarea></textarea></div>',
    '  <div class="agent-chat__composer-actions"></div>',
    "</div>",
  ].join("");
}

function getButton(): HTMLElement | null {
  return document.querySelector<HTMLElement>(BTN_SELECTOR);
}

function requireButton(): HTMLElement {
  const btn = getButton();
  if (!btn) {
    throw new Error("expected desensitize button to be mounted");
  }
  return btn;
}

function getTick(h: Harness): () => void {
  const fn = h.poll.mock.calls[0]?.[0];
  if (typeof fn !== "function") {
    throw new Error("expected Pinkie.domWatch.poll to be called with a callback");
  }
  return fn;
}

function getListener(mock: Mock<ListenerFn>, type: string): EventListenerOrEventListenerObject {
  const call = mock.mock.calls.find(([t]) => t === type);
  if (!call) {
    throw new Error(`expected a "${type}" listener to be registered`);
  }
  return call[1];
}

function fire(listener: EventListenerOrEventListenerObject, type: string): void {
  const event = new Event(type);
  if (typeof listener === "function") {
    listener(event);
  } else {
    listener.handleEvent(event);
  }
}

afterEach(() => {
  while (handles.length > 0) {
    handles.pop()?.dispose();
  }
  document.body.innerHTML = "";
  document.querySelectorAll(`#${STYLE_ID}`).forEach((el) => el.remove());
  document.querySelectorAll(`#${POP_ID}`).forEach((el) => el.remove());
  setMode(null);
  vi.restoreAllMocks();
});

describe("installDesensitize guards", () => {
  it("steps aside when the legacy script already claimed the guard", () => {
    setMode("unrestricted");
    mountComposer();
    const h = makeHarness();
    h.root[GUARD_KEY] = true;

    expect(install(h.root)).toBeNull();
    expect(h.poll).not.toHaveBeenCalled();
    expect(h.addEventListener).not.toHaveBeenCalled();
    expect(getButton()).toBeNull();
    expect(document.getElementById(STYLE_ID)).toBeNull();
    expect(h.root[GUARD_KEY]).toBe(true);
  });

  it("is idempotent: a second install on the same root returns null", () => {
    setMode("unrestricted");
    mountComposer();
    const h = makeHarness();

    const first = install(h.root);
    expect(first).not.toBeNull();
    expect(h.root[GUARD_KEY]).toBe(true);

    expect(install(h.root)).toBeNull();
    expect(h.poll).toHaveBeenCalledTimes(1);
    expect(document.querySelectorAll(BTN_SELECTOR)).toHaveLength(1);
  });

  it("returns null without claiming the guard when document is missing", () => {
    const h = makeHarness();
    delete h.root.document;

    expect(install(h.root)).toBeNull();
    expect(GUARD_KEY in h.root).toBe(false);
    expect(h.poll).not.toHaveBeenCalled();
    expect(h.addEventListener).not.toHaveBeenCalled();
  });
});

describe("non-unrestricted mode (cle-core baseline stays untouched)", () => {
  it('does not mount the button or CSS when data-laolao-mode="chat"', () => {
    setMode("chat");
    mountComposer();
    const h = makeHarness();

    requireHandle(install(h.root));
    getTick(h)();

    expect(getButton()).toBeNull();
    expect(document.getElementById(STYLE_ID)).toBeNull();
    expect(document.getElementById(POP_ID)).toBeNull();
  });

  it("does not mount the button or CSS when data-laolao-mode is absent", () => {
    setMode(null);
    mountComposer();
    const h = makeHarness();

    const handle = requireHandle(install(h.root));
    handle.sync();

    expect(getButton()).toBeNull();
    expect(document.getElementById(STYLE_ID)).toBeNull();
  });
});

describe("unrestricted mode", () => {
  it("mounts the button and CSS, registers the poll, and opens the popover on click", () => {
    setMode("unrestricted");
    mountComposer();
    const h = makeHarness();

    requireHandle(install(h.root));

    expect(h.poll).toHaveBeenCalledTimes(1);
    expect(h.poll).toHaveBeenCalledWith(expect.any(Function), POLL_INTERVAL_MS);
    expect(h.addEventListener).toHaveBeenCalledWith("popstate", expect.any(Function));
    expect(h.addEventListener).toHaveBeenCalledWith("laolao:modechange", expect.any(Function));

    const btn = requireButton();
    expect(btn.closest(".agent-chat__composer-actions")).not.toBeNull();
    expect(document.getElementById(STYLE_ID)).not.toBeNull();

    expect(document.getElementById(POP_ID)).toBeNull();
    btn.click();
    expect(document.getElementById(POP_ID)).not.toBeNull();
  });

  it("opens the rewrite the legacy script saved in localStorage, even when sessionStorage exists", () => {
    setMode("unrestricted");
    mountComposer();
    const h = makeHarness();
    const local = makeStorage();
    local.setItem("laolao:ds-tgt", "改写后的示例");
    h.root.localStorage = local;

    requireHandle(install(h.root));
    requireButton().click();

    const pop = document.getElementById(POP_ID);
    expect(pop?.querySelector<HTMLElement>("#ds-result")?.style.display).toBe("flex");
    expect(pop?.querySelector<HTMLTextAreaElement>("#ds-tgt")?.value).toBe("改写后的示例");
  });

  it("does not duplicate the button or CSS across repeated polls", () => {
    setMode("unrestricted");
    mountComposer();
    const h = makeHarness();

    requireHandle(install(h.root));
    const tick = getTick(h);
    tick();
    tick();

    expect(document.querySelectorAll(BTN_SELECTOR)).toHaveLength(1);
    expect(document.querySelectorAll(`#${STYLE_ID}`)).toHaveLength(1);
  });

  it("mounts the button once the composer actions appear on a later poll", () => {
    setMode("unrestricted");
    const h = makeHarness();

    requireHandle(install(h.root));
    expect(getButton()).toBeNull();

    mountComposer();
    getTick(h)();

    expect(getButton()).not.toBeNull();
  });

  it("defers rendering to requestAnimationFrame when available", () => {
    setMode("unrestricted");
    mountComposer();
    const h = makeHarness();
    const frames: Array<() => void> = [];
    h.root.requestAnimationFrame = (cb: () => void): number => {
      frames.push(cb);
      return frames.length;
    };

    requireHandle(install(h.root));
    getButton()?.remove();

    const tick = getTick(h);
    tick();
    tick();
    expect(frames).toHaveLength(1);
    expect(getButton()).toBeNull();

    frames[0]?.();
    expect(getButton()).not.toBeNull();
  });
});

describe("mode switch away from unrestricted", () => {
  it("removes the button and closes the popover on the next poll", () => {
    setMode("unrestricted");
    mountComposer();
    const h = makeHarness();

    requireHandle(install(h.root));
    requireButton().click();
    expect(document.getElementById(POP_ID)).not.toBeNull();

    setMode("chat");
    getTick(h)();

    expect(getButton()).toBeNull();
    expect(document.getElementById(POP_ID)).toBeNull();
  });

  it("reacts to laolao:modechange events", () => {
    setMode("unrestricted");
    mountComposer();
    const h = makeHarness();

    requireHandle(install(h.root));
    requireButton().click();
    expect(document.getElementById(POP_ID)).not.toBeNull();

    setMode(null);
    fire(getListener(h.addEventListener, "laolao:modechange"), "laolao:modechange");

    expect(getButton()).toBeNull();
    expect(document.getElementById(POP_ID)).toBeNull();
  });

  it("remounts the button when switching back to unrestricted", () => {
    setMode("unrestricted");
    mountComposer();
    const h = makeHarness();

    requireHandle(install(h.root));
    const tick = getTick(h);

    setMode("chat");
    tick();
    expect(getButton()).toBeNull();

    setMode("unrestricted");
    tick();
    expect(getButton()).not.toBeNull();
  });
});

describe("dispose", () => {
  it("stops the poll, removes listeners and DOM, and clears the guard", () => {
    setMode("unrestricted");
    mountComposer();
    const h = makeHarness();

    const handle = requireHandle(install(h.root));
    requireButton().click();
    expect(document.getElementById(POP_ID)).not.toBeNull();

    const popstate = getListener(h.addEventListener, "popstate");
    const modechange = getListener(h.addEventListener, "laolao:modechange");

    handle.dispose();

    expect(h.stopPoll).toHaveBeenCalledTimes(1);
    expect(h.removeEventListener).toHaveBeenCalledWith("popstate", popstate);
    expect(h.removeEventListener).toHaveBeenCalledWith("laolao:modechange", modechange);
    expect(getButton()).toBeNull();
    expect(document.getElementById(POP_ID)).toBeNull();
    expect(GUARD_KEY in h.root).toBe(false);
  });

  it("is idempotent and ignores late polls", () => {
    setMode("unrestricted");
    mountComposer();
    const h = makeHarness();

    const handle = requireHandle(install(h.root));
    const tick = getTick(h);

    handle.dispose();
    handle.dispose();
    expect(h.stopPoll).toHaveBeenCalledTimes(1);
    expect(h.removeEventListener).toHaveBeenCalledTimes(2);

    tick();
    handle.sync();
    expect(getButton()).toBeNull();
  });

  it("allows a fresh install after dispose", () => {
    setMode("unrestricted");
    mountComposer();
    const h = makeHarness();

    requireHandle(install(h.root)).dispose();

    expect(install(h.root)).not.toBeNull();
    expect(h.root[GUARD_KEY]).toBe(true);
    expect(getButton()).not.toBeNull();
  });

  it("stops an object poll handle via its stop() method", () => {
    setMode("chat");
    const stop = vi.fn<() => void>();
    const h = makeHarness({ pollHandle: { stop } });

    requireHandle(install(h.root)).dispose();

    expect(stop).toHaveBeenCalledTimes(1);
  });

  it("clears a numeric poll handle via root.clearInterval", () => {
    setMode("chat");
    const h = makeHarness({ pollHandle: 42 });
    const clearIntervalSpy = vi.fn();
    h.root.clearInterval = clearIntervalSpy as unknown as typeof clearInterval;

    requireHandle(install(h.root)).dispose();

    expect(clearIntervalSpy).toHaveBeenCalledWith(42);
  });

  it("tolerates a missing Pinkie.domWatch.poll", () => {
    setMode("unrestricted");
    mountComposer();
    const h = makeHarness();
    delete h.root.Pinkie;

    const handle = requireHandle(install(h.root));
    expect(getButton()).not.toBeNull();

    handle.dispose();
    expect(getButton()).toBeNull();
    expect(GUARD_KEY in h.root).toBe(false);
  });
});
