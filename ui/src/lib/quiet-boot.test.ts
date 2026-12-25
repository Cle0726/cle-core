/* @vitest-environment jsdom */

// K6-17 quiet boot: native scheduler behind window.__pinkieQuiet. Covers the
// Metre toggle, late registration, interval(), loadSignature(), the gateway
// report (pinkie.quiet.set + renewal), legacy inertness and rest-boot.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { poll, stats, type DomWatchEnv } from "./dom-watch/dom-watch.ts";
import {
  GATEWAY_READY_EVENT,
  QUIET_RENEW_MS,
  installQuiet,
  resetQuietForTests,
} from "./quiet-boot.ts";
import { installRest } from "./rest-boot.ts";

// Built names keep the dangling-underscore globals out of member expressions.
const QUIET = ["__pinkie", "Quiet"].join("");
const SIDEBAR = ["__laolao", "Sidebar"].join("");

type Target = Record<string, any> & EventTarget;

// A fresh target per test: the bridge property is non-configurable.
function makeTarget(): Target {
  const target = new EventTarget() as Target;
  target.document = document;
  return target;
}

// MutationObserver callbacks run as microtasks.
const flush = async () => {
  for (let i = 0; i < 3; i += 1) {
    await Promise.resolve();
  }
};
const root = () => document.documentElement;
const setMode = async (mode: string) => {
  root().setAttribute("data-laolao-mode", mode);
  await flush();
};

beforeEach(() => {
  root().removeAttribute("data-laolao-mode");
  root().removeAttribute("data-pinkie-quiet");
  root().removeAttribute("data-laolao-splash-metre");
  for (const node of document.querySelectorAll("script")) {
    node.remove();
  }
});
afterEach(() => {
  resetQuietForTests();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("installQuiet", () => {
  it("publishes the bridge and suspends/resumes with the Metre mode", async () => {
    const t = makeTarget();
    const bridge = installQuiet(t)!;
    expect(bridge).not.toBeNull();
    expect(t[QUIET]).toBe(bridge);
    expect(bridge.quiet).toBe(false);
    const suspend = vi.fn();
    const resume = vi.fn();
    bridge.register("m", { suspend, resume });
    const events: boolean[] = [];
    t.addEventListener("pinkie:quiet-change", (e) =>
      events.push((e as CustomEvent<{ quiet: boolean }>).detail.quiet),
    );
    await setMode("metre");
    expect(bridge.quiet).toBe(true);
    expect(root().hasAttribute("data-pinkie-quiet")).toBe(true);
    expect(suspend).toHaveBeenCalledTimes(1);
    await setMode("pinkie");
    expect(resume).toHaveBeenCalledTimes(1);
    expect(root().hasAttribute("data-pinkie-quiet")).toBe(false);
    expect(events).toEqual([true, false]);
  });

  it("publishes a frozen, non-configurable accessor aliased on Pinkie.quiet", () => {
    const t = makeTarget();
    const bridge = installQuiet(t)!;
    const descriptor = Object.getOwnPropertyDescriptor(t, QUIET)!;
    expect(descriptor.configurable).toBe(false);
    expect(typeof descriptor.get).toBe("function");
    expect(Object.isFrozen(bridge)).toBe(true);
    expect(t.Pinkie.quiet).toBe(bridge);
    // A late strict-mode assignment is ignored instead of throwing.
    expect(() => {
      t[QUIET] = { quiet: true };
    }).not.toThrow();
    expect(t[QUIET]).toBe(bridge);
    expect("_apply" in bridge).toBe(false);
    expect(Object.keys(bridge).toSorted()).toEqual([
      "interval",
      "list",
      "loadSignature",
      "quiet",
      "register",
      "signatureMotion",
      "unregister",
    ]);
  });

  it("suspends a module that registers while already quiet; list/unregister track it", () => {
    root().setAttribute("data-laolao-mode", "metre");
    const bridge = installQuiet(makeTarget())!;
    const suspend = vi.fn();
    bridge.register("late", { suspend });
    bridge.register("other");
    expect(suspend).toHaveBeenCalledTimes(1);
    expect(bridge.list()).toEqual([
      { name: "late", suspended: true },
      { name: "other", suspended: true },
    ]);
    expect(bridge.unregister("late")).toBe(true);
    expect(bridge.unregister("late")).toBe(false);
    expect(bridge.list()).toEqual([{ name: "other", suspended: true }]);
  });

  it("suspends registration before the first frame of a Metre splash and same-turn mode change", async () => {
    root().setAttribute("data-laolao-splash-metre", "");
    const bridge = installQuiet(makeTarget())!;
    const suspend = vi.fn();
    const resume = vi.fn();
    bridge.register("heavy", { suspend, resume });
    expect(bridge.quiet).toBe(true);
    expect(root().hasAttribute("data-pinkie-quiet")).toBe(true);
    expect(suspend).toHaveBeenCalledOnce();
    root().setAttribute("data-laolao-mode", "metre");
    await flush();
    expect(resume).not.toHaveBeenCalled();
    root().setAttribute("data-laolao-mode", "chat");
    await flush();
    expect(resume).toHaveBeenCalledOnce();
    root().setAttribute("data-laolao-mode", "metre");
    const late = vi.fn();
    bridge.register("late-heavy", { suspend: late });
    expect(late).toHaveBeenCalledOnce();
    expect(bridge.list()).toEqual([
      { name: "heavy", suspended: true },
      { name: "late-heavy", suspended: true },
    ]);
    await flush();
    expect(late).toHaveBeenCalledOnce();
  });

  it("interval() stops in Metre and restarts on leaving", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval", "setTimeout", "clearTimeout"] });
    const bridge = installQuiet(makeTarget())!;
    const fn = vi.fn();
    expect(bridge.interval("poll", fn, 100)).toBe(true);
    vi.advanceTimersByTime(250);
    expect(fn).toHaveBeenCalledTimes(2);
    await setMode("metre");
    vi.advanceTimersByTime(1000);
    expect(fn).toHaveBeenCalledTimes(2);
    await setMode("pinkie");
    vi.advanceTimersByTime(100);
    expect(fn).toHaveBeenCalledTimes(3);
  });

  it("a throwing hook does not stop the others", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const bridge = installQuiet(makeTarget())!;
    const ok = vi.fn();
    bridge.register("bad", {
      suspend: () => {
        throw new Error("x");
      },
    });
    bridge.register("ok", { suspend: ok });
    await setMode("metre");
    expect(ok).toHaveBeenCalledTimes(1);
  });

  it("is inert when a legacy injection owns __pinkieQuiet (no double run)", async () => {
    const t = makeTarget();
    const legacy = Object.freeze({ quiet: false, register: vi.fn() });
    t[QUIET] = legacy;
    expect(installQuiet(t)).toBeNull();
    expect(t[QUIET]).toBe(legacy);
    expect(t.Pinkie).toBeUndefined();
    await setMode("metre");
    expect(root().hasAttribute("data-pinkie-quiet")).toBe(false);
  });
});

describe("loadSignature", () => {
  it("activates the deferred signature script once and keeps window.gsap", async () => {
    const entry = document.createElement("script");
    entry.type = "application/x-pinkie-legacy";
    entry.dataset.pinkieSignature = "";
    entry.src = "/signature.js";
    document.head.append(entry);
    const t = makeTarget();
    const bridge = installQuiet(t)!;

    const first = bridge.loadSignature();
    expect(first).toBeInstanceOf(Promise);
    expect(entry.isConnected).toBe(false);
    const live = document.querySelector<HTMLScriptElement>('script[src$="/signature.js"]')!;
    expect(live.type).toBe("");
    expect(live.async).toBe(false);
    // The entry is gone, so a second call returns the cached promise.
    expect(bridge.loadSignature()).toBe(first);

    const gsap = { ticker: {} };
    t.gsap = gsap;
    live.dispatchEvent(new Event("load"));
    await first;
    expect(bridge.signatureMotion).toBe(gsap);
  });

  it("resolves on a load error too", async () => {
    const entry = document.createElement("script");
    entry.type = "application/x-pinkie-legacy";
    entry.dataset.pinkieSignature = "";
    entry.src = "/missing.js";
    document.head.append(entry);
    const bridge = installQuiet(makeTarget())!;
    const pending = bridge.loadSignature();
    document.querySelector('script[src$="/missing.js"]')!.dispatchEvent(new Event("error"));
    await expect(pending).resolves.toBeUndefined();
  });

  it("returns undefined when the page has no signature entry", () => {
    const other = document.createElement("script");
    other.type = "application/x-pinkie-legacy";
    other.src = "/study.js";
    document.head.append(other);
    const bridge = installQuiet(makeTarget())!;
    expect(bridge.loadSignature()).toBeUndefined();
    expect(bridge.signatureMotion).toBeUndefined();
    // Non-signature legacy scripts stay inert (loadLegacy is not migrated).
    expect(other.isConnected).toBe(true);
  });
});

describe("inert vendor compatibility", () => {
  function addVendor(src: string, marker?: "signature" | "inert") {
    const entry = document.createElement("script");
    entry.type = "application/x-pinkie-legacy";
    entry.src = src;
    if (marker === "signature") {
      entry.dataset.pinkieSignature = "";
    } else if (marker === "inert") {
      entry.type = "application/x-pinkie-inert";
      entry.dataset.pinkieInert = "";
    }
    document.head.append(entry);
    return entry;
  }
  it("leaves classic vendors inert until deferred scripts have finished, even when boot begins in interactive readyState", async () => {
    vi.spyOn(document, "readyState", "get").mockReturnValue("interactive");
    const vendor = addVendor("/vendor/gsap.js");
    const t = makeTarget();
    const quiet = installQuiet(t)!;
    const suspend = vi.fn();
    quiet.register("early-module", { suspend });
    await flush();
    expect(vendor.isConnected).toBe(true);
    expect(quiet.list()).toEqual([{ name: "early-module", suspended: false }]);
    document.dispatchEvent(new Event("DOMContentLoaded"));
    await flush();
    expect(vendor.isConnected).toBe(false);
    t.dispatchEvent(new Event("load"));
    expect(document.querySelectorAll('script[src$="/vendor/gsap.js"]')).toHaveLength(1);
    await setMode("metre");
    expect(suspend).toHaveBeenCalledOnce();
  });

  it("holds inert resources through the Metre splash and activates the classic batch in order once", async () => {
    root().setAttribute("data-laolao-splash-metre", "");
    const signature = addVendor("/signature.js", "signature");
    const before = addVendor("/vendor/study-desk-before.js", "inert");
    const vendor = addVendor("/vendor/gsap.js");
    vendor.setAttribute("integrity", "sha384-fixture");
    const after = addVendor("/vendor/study-desk-after.js", "inert");
    const t = makeTarget();
    installQuiet(t);
    document.dispatchEvent(new Event("DOMContentLoaded"));
    await flush();
    expect([signature, before, vendor, after].every((node) => node.isConnected)).toBe(true);
    await setMode("metre");
    expect(before.isConnected).toBe(true);
    await setMode("chat");
    expect([signature, before, vendor, after].every((node) => !node.isConnected)).toBe(true);
    const scripts = [...document.querySelectorAll<HTMLScriptElement>("script[src]")];
    expect(scripts.map((node) => new URL(node.src).pathname)).toEqual([
      "/signature.js",
      "/vendor/study-desk-before.js",
      "/vendor/gsap.js",
      "/vendor/study-desk-after.js",
    ]);
    expect(scripts.every((node) => !node.type && node.async === false)).toBe(true);
    expect(scripts[2]?.getAttribute("integrity")).toBe("sha384-fixture");
    for (const script of scripts) {
      script.dispatchEvent(new Event("load"));
    }
    await setMode("metre");
    await setMode("chat");
    expect([...document.querySelectorAll("script[src]")]).toEqual(scripts);
  });
  it("sleeps both motion tickers on entering Metre and after the pending batch settles", async () => {
    root().setAttribute("data-laolao-mode", "chat");
    addVendor("/vendor/one.js", "inert");
    addVendor("/vendor/two.js");
    const t = makeTarget();
    const pageSleep = vi.fn();
    const deskSleep = vi.fn();
    t.gsap = { ticker: { sleep: pageSleep } };
    t["__pinkieDeskVendors"] = { gsap: { ticker: { sleep: deskSleep } } };
    installQuiet(t);
    document.dispatchEvent(new Event("DOMContentLoaded"));
    await flush();
    expect(pageSleep).not.toHaveBeenCalled();
    await setMode("metre");
    expect(pageSleep).toHaveBeenCalledTimes(1);
    expect(deskSleep).toHaveBeenCalledTimes(1);
    const scripts = [...document.querySelectorAll<HTMLScriptElement>("script[src]")];
    expect(scripts.every((script) => !script.type)).toBe(true);
    scripts[0]?.dispatchEvent(new Event("load"));
    scripts[1]?.dispatchEvent(new Event("error"));
    await flush();
    expect(pageSleep).toHaveBeenCalledTimes(2);
    expect(deskSleep).toHaveBeenCalledTimes(2);
  });
  it("does not throw when the page has neither inert scripts nor ticker hooks", async () => {
    const t = makeTarget();
    t.gsap = { ticker: {} };
    const bridge = installQuiet(t)!;
    await setMode("metre");
    expect(bridge.quiet).toBe(true);
    await setMode("chat");
    expect(bridge.quiet).toBe(false);
    expect(document.querySelector("script[src]")).toBeNull();
  });
});

describe("gateway report (pinkie.quiet.set)", () => {
  it("tells the gateway on each change and renews every 10 minutes in Metre", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval", "setTimeout", "clearTimeout"] });
    const t = makeTarget();
    const gwRequest = vi.fn(() => Promise.resolve({ ok: true }));
    t[SIDEBAR] = { gwRequest };
    installQuiet(t);
    expect(gwRequest).not.toHaveBeenCalled();

    await setMode("metre");
    expect(gwRequest).toHaveBeenCalledTimes(1);
    expect(gwRequest).toHaveBeenLastCalledWith("pinkie.quiet.set", { quiet: true }, 8000);
    vi.advanceTimersByTime(QUIET_RENEW_MS);
    expect(gwRequest).toHaveBeenCalledTimes(2);
    expect(gwRequest).toHaveBeenLastCalledWith("pinkie.quiet.set", { quiet: true }, 8000);

    await setMode("pinkie");
    expect(gwRequest).toHaveBeenCalledTimes(3);
    expect(gwRequest).toHaveBeenLastCalledWith("pinkie.quiet.set", { quiet: false }, 8000);
    // Outside Metre the renewal timer is gone.
    vi.advanceTimersByTime(QUIET_RENEW_MS * 3);
    expect(gwRequest).toHaveBeenCalledTimes(3);
  });

  it("starts renewing right away when the page boots in Metre", () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval", "setTimeout", "clearTimeout"] });
    root().setAttribute("data-laolao-mode", "metre");
    const t = makeTarget();
    installQuiet(t);
    // The sidebar bridge arrives later and is read lazily.
    const gwRequest = vi.fn(() => Promise.resolve());
    t[SIDEBAR] = { gwRequest };
    vi.advanceTimersByTime(QUIET_RENEW_MS);
    expect(gwRequest).toHaveBeenCalledTimes(1);
    expect(gwRequest).toHaveBeenLastCalledWith("pinkie.quiet.set", { quiet: true }, 8000);
  });

  it("reports the current state again on pinkie:sidebar-gateway-ready", async () => {
    const t = makeTarget();
    installQuiet(t);
    await setMode("metre");
    const gwRequest = vi.fn(() => Promise.resolve());
    t[SIDEBAR] = { gwRequest };
    t.dispatchEvent(new Event(GATEWAY_READY_EVENT));
    expect(gwRequest).toHaveBeenCalledWith("pinkie.quiet.set", { quiet: true }, 8000);
  });

  it("swallows a missing gateway, a rejection and a throw", async () => {
    const t = makeTarget();
    const bridge = installQuiet(t)!;
    await setMode("metre");
    t[SIDEBAR] = { gwRequest: vi.fn(() => Promise.reject(new Error("offline"))) };
    await setMode("pinkie");
    t[SIDEBAR] = {
      gwRequest: () => {
        throw new Error("boom");
      },
    };
    await setMode("metre");
    await flush();
    expect(bridge.quiet).toBe(true);
  });
});

describe("rest-boot", () => {
  it("registers with the native quiet bridge", async () => {
    const t = makeTarget();
    const bridge = installQuiet(t)!;
    const rest = installRest(t as never);
    expect(rest).not.toBeNull();
    expect(bridge.list().map((entry) => entry.name)).toContain("rest");
    // rest-boot registered itself as "rest": a later Metre switch suspends it.
    await setMode("metre");
    expect(bridge.quiet).toBe(true);
    expect(rest!.inspect().running).toBe(false);
  });
});

describe("native-only short-poll pacing", () => {
  function browserTarget() {
    const t = makeTarget();
    Object.assign(t, {
      setInterval: window.setInterval.bind(window),
      clearInterval: window.clearInterval.bind(window),
      setTimeout: window.setTimeout.bind(window),
      clearTimeout: window.clearTimeout.bind(window),
    });
    return t;
  }

  it("restores an outstanding deep-idle short poll immediately when leaving Metre", async () => {
    vi.useFakeTimers();
    root().setAttribute("data-laolao-mode", "metre");
    const t = browserTarget();
    const bridge = installQuiet(t)!;
    const fn = vi.fn();
    const id = t.setInterval(fn, 1000, "synthetic");
    vi.advanceTimersByTime(62_000);
    const before = fn.mock.calls.length;
    expect(before).toBeLessThan(62);
    expect(bridge.quiet).toBe(true);
    await setMode("chat");
    vi.advanceTimersByTime(0);
    expect(fn).toHaveBeenCalledTimes(before + 1);
    expect(fn).toHaveBeenLastCalledWith("synthetic");
    vi.advanceTimersByTime(1000);
    expect(fn).toHaveBeenCalledTimes(before + 2);
    t.clearTimeout(id);
    vi.advanceTimersByTime(30_000);
    expect(fn).toHaveBeenCalledTimes(before + 2);
  });

  it("keeps DOM Watch handles paired with their original timer owner across quiet boot", () => {
    vi.useFakeTimers();
    root().setAttribute("data-laolao-mode", "metre");
    const t = browserTarget();
    const scope = (): DomWatchEnv => ({
      doc: document,
      setInterval: t.setInterval as DomWatchEnv["setInterval"],
      clearInterval: t.clearInterval as DomWatchEnv["clearInterval"],
    });
    const count = stats().timerCount;
    const early = vi.fn();
    const late = vi.fn();
    const earlyHandle = poll(early, 1000, {}, scope());
    installQuiet(t);
    const lateHandle = poll(late, 1000, {}, scope());
    try {
      vi.advanceTimersByTime(62_000);
      expect(early).toHaveBeenCalledTimes(62);
      expect(late.mock.calls.length).toBeLessThan(62);
      expect(stats().timerCount).toBe(count + 2);
      const stopped = late.mock.calls.length;
      earlyHandle.stop();
      lateHandle.stop();
      vi.advanceTimersByTime(30_000);
      expect(early).toHaveBeenCalledTimes(62);
      expect(late).toHaveBeenCalledTimes(stopped);
      expect(stats().timerCount).toBe(count);
    } finally {
      earlyHandle.stop();
      lateHandle.stop();
    }
  });

  it("wakes on input and chat/agent activity, but never on RPC responses", async () => {
    vi.useFakeTimers();
    root().setAttribute("data-laolao-mode", "metre");
    const t = browserTarget();
    installQuiet(t);
    const fn = vi.fn();
    t.setInterval(fn, 1000);
    vi.advanceTimersByTime(62_000);
    const before = fn.mock.calls.length;
    t.dispatchEvent(new CustomEvent("pinkie:gateway-event", { detail: { event: "response" } }));
    vi.advanceTimersByTime(0);
    expect(fn).toHaveBeenCalledTimes(before);
    t.dispatchEvent(new CustomEvent("pinkie:gateway-event", { detail: { event: "chat" } }));
    vi.advanceTimersByTime(0);
    expect(fn).toHaveBeenCalledTimes(before + 1);
    vi.advanceTimersByTime(62_000);
    const second = fn.mock.calls.length;
    t.dispatchEvent(new Event("pointerdown"));
    vi.advanceTimersByTime(0);
    expect(fn).toHaveBeenCalledTimes(second + 1);
  });

  it("wakes a delayed poll on the synthetic socket's chat/agent discriminator only", () => {
    vi.useFakeTimers();
    root().setAttribute("data-laolao-mode", "metre");
    const t = browserTarget();
    class FakeSocket extends EventTarget {}
    t.WebSocket = FakeSocket;
    const beforeSocket = t.WebSocket;
    installQuiet(t);
    const socket = new t.WebSocket();
    expect(socket).toBeInstanceOf(FakeSocket);
    const fn = vi.fn();
    t.setInterval(fn, 1000);
    vi.advanceTimersByTime(62_000);
    const before = fn.mock.calls.length;
    for (const data of [
      '{"type":"res","ok":true,"payload":{"event":"chat"}}',
      '{"event":"agent"}',
      '{"type":"event","event":"tick"}',
      '{"type":"event","event":"agent"',
    ]) {
      socket.dispatchEvent(new MessageEvent("message", { data }));
      vi.advanceTimersByTime(0);
      expect(fn).toHaveBeenCalledTimes(before);
    }
    socket.dispatchEvent(new MessageEvent("message", { data: '{"type":"event","event":"agent"}' }));
    vi.advanceTimersByTime(0);
    expect(fn).toHaveBeenCalledTimes(before + 1);
    vi.advanceTimersByTime(62_000);
    const second = fn.mock.calls.length;
    socket.dispatchEvent(
      new MessageEvent("message", {
        data: `${" ".repeat(250)}{ "event" : "chat", "type" : "event" }`,
      }),
    );
    vi.advanceTimersByTime(0);
    expect(fn).toHaveBeenCalledTimes(second + 1);
    vi.advanceTimersByTime(62_000);
    const third = fn.mock.calls.length;
    const payload = "x".repeat(1_048_576);
    socket.dispatchEvent(
      new MessageEvent("message", {
        data: JSON.stringify({ type: "res", payload: { type: "event", event: "agent", payload } }),
      }),
    );
    vi.advanceTimersByTime(0);
    expect(fn).toHaveBeenCalledTimes(third);
    socket.dispatchEvent(
      new MessageEvent("message", {
        data: JSON.stringify({ type: "event", event: "chat", payload }),
      }),
    );
    vi.advanceTimersByTime(0);
    expect(fn).toHaveBeenCalledTimes(third + 1);
    resetQuietForTests();
    expect(t.WebSocket).toBe(beforeSocket);
  });

  it("leaves existing legacy timer and socket ownership intact", () => {
    const t = browserTarget();
    const native = t.setInterval;
    t[QUIET] = {};
    expect(installQuiet(t)).toBeNull();
    expect(t.setInterval).toBe(native);
  });

  it("cleans up replaced and unregistered native intervals", () => {
    vi.useFakeTimers();
    const bridge = installQuiet(makeTarget())!;
    const first = vi.fn();
    const second = vi.fn();
    bridge.interval("same", first, 100);
    bridge.interval("same", second, 100);
    vi.advanceTimersByTime(100);
    expect(first).not.toHaveBeenCalled();
    expect(second).toHaveBeenCalledTimes(1);
    bridge.unregister("same");
    vi.advanceTimersByTime(500);
    expect(second).toHaveBeenCalledTimes(1);
  });
});
