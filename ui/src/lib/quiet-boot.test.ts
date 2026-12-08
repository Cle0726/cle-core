/* @vitest-environment jsdom */

// K6-17 quiet boot: native scheduler behind window.__pinkieQuiet. Covers the
// Metre toggle, late registration, interval(), loadSignature(), the gateway
// report (pinkie.quiet.set + renewal), legacy inertness and rest-boot.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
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
