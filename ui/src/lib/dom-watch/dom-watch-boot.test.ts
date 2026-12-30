/* @vitest-environment jsdom */

// K6 dom-watch boot: window.Pinkie.domWatch publishing contract.
import { afterEach, describe, expect, it, vi } from "vitest";
import { DOM_WATCH_API, installDomWatch } from "./dom-watch-boot.ts";

const sleep = (ms: number): Promise<void> =>
  new Promise((resolve) => {
    setTimeout(resolve, ms);
  });

describe("installDomWatch", () => {
  afterEach(() => vi.useRealTimers());

  it("publishes the frozen API on a fresh target", () => {
    const target: Record<string, unknown> = {};
    expect(installDomWatch(target)).toBe(true);
    expect((target.Pinkie as { domWatch: unknown }).domWatch).toBe(DOM_WATCH_API);
    expect(Object.isFrozen(DOM_WATCH_API)).toBe(true);
    expect(Object.keys(DOM_WATCH_API).toSorted()).toEqual(
      [
        "createObserver",
        "every",
        "observe",
        "placeInRail",
        "poll",
        "stats",
        "watch",
        "watchTree",
      ].toSorted(),
    );
  });

  it("places the seven shared rail entries in fixed order for every mount sequence", () => {
    const order = [
      "pinkie-night-rail-entry",
      "pinkie-laser-rail-entry",
      "laolao-browser-workspace-entry",
      "pinkie-whiteboard-entry",
      "pinkie-party-entry",
      "pinkie-roundtable-entry",
      "pinkie-power-entry",
    ];
    function* permutations(items: string[]): Generator<string[]> {
      if (!items.length) {
        yield [];
      }
      for (const [index, item] of items.entries()) {
        for (const rest of permutations(items.filter((_, i) => i !== index))) {
          yield [item, ...rest];
        }
      }
    }
    let checked = 0;
    for (const sequence of permutations(order)) {
      const rail = document.createElement("div");
      for (const id of sequence) {
        const entry = document.createElement("button");
        entry.id = id;
        expect(DOM_WATCH_API.placeInRail(rail, entry)).toBe(entry);
      }
      expect(Array.from(rail.children, (child) => child.id)).toEqual(order);
      checked++;
    }
    expect(checked).toBe(5040);
  });

  it("keeps legacy ordering of unknown entries and reuses existing nodes", () => {
    const rail = document.createElement("div");
    const ids = ["unregistered", "pinkie-power-entry", "pinkie-night-rail-entry", "another"];
    for (const id of ids) {
      const entry = document.createElement("button");
      entry.id = id;
      DOM_WATCH_API.placeInRail(rail, entry);
    }
    const night = rail.querySelector("#pinkie-night-rail-entry")!;
    DOM_WATCH_API.placeInRail(rail, night);
    expect(Array.from(rail.children, (child) => child.id)).toEqual([
      "unregistered",
      "another",
      "pinkie-night-rail-entry",
      "pinkie-power-entry",
    ]);
    expect(rail.querySelector("#pinkie-night-rail-entry")).toBe(night);
  });

  it("adds to an existing Pinkie namespace without replacing it", () => {
    const pinkie = { other: 1 };
    const target: Record<string, unknown> = { Pinkie: pinkie };
    expect(installDomWatch(target)).toBe(true);
    expect(target.Pinkie).toBe(pinkie);
    expect(pinkie).toMatchObject({ other: 1, domWatch: DOM_WATCH_API });
  });

  it("never overwrites a foreign domWatch or a non-object Pinkie", () => {
    const legacy = { watch() {} };
    const target: Record<string, unknown> = { Pinkie: { domWatch: legacy } };
    expect(installDomWatch(target)).toBe(false);
    expect((target.Pinkie as { domWatch: unknown }).domWatch).toBe(legacy);
    const foreign: Record<string, unknown> = { Pinkie: "legacy" };
    expect(installDomWatch(foreign)).toBe(false);
    expect(foreign.Pinkie).toBe("legacy");
  });

  it.each([undefined, null, false, 0, ""])(
    "takes over the falsey legacy placeholder %s",
    (slot) => {
      const pinkie: Record<string, unknown> = { domWatch: slot, other: 1 };
      const target = { Pinkie: pinkie };
      expect(installDomWatch(target)).toBe(true);
      expect(target.Pinkie).toBe(pinkie);
      expect(pinkie.domWatch).toBe(DOM_WATCH_API);
      expect(pinkie.other).toBe(1);
    },
  );

  it.each([undefined, null, false, 0, ""])(
    "creates the namespace from the falsey legacy value %s",
    (namespace) => {
      const target: Record<string, unknown> = { Pinkie: namespace };
      expect(installDomWatch(target)).toBe(true);
      expect((target.Pinkie as { domWatch: unknown }).domWatch).toBe(DOM_WATCH_API);
    },
  );

  it("preserves an inherited truthy DOM-watch owner like the legacy boot", () => {
    const foreign = { watch() {} };
    const pinkie = Object.create({ domWatch: foreign }) as Record<string, unknown>;
    expect(installDomWatch({ Pinkie: pinkie })).toBe(false);
    expect(pinkie.domWatch).toBe(foreign);
    expect(Object.hasOwn(pinkie, "domWatch")).toBe(false);
  });

  it("is idempotent across repeated boots", () => {
    const target: Record<string, unknown> = {};
    expect(installDomWatch(target)).toBe(true);
    expect(installDomWatch(target)).toBe(false);
  });

  it("createObserver returns a real MutationObserver with .watch(subtree)", async () => {
    const records: number[] = [];
    const observer = DOM_WATCH_API.createObserver((list) => records.push(list.length));
    expect(observer).toBeInstanceOf(MutationObserver);
    const host = document.createElement("div");
    document.body.append(host);
    observer.watch(host, { childList: true });
    const child = document.createElement("span");
    host.append(document.createElement("p"));
    host.querySelector("p")?.append(child);
    await Promise.resolve();
    expect(records.length).toBeGreaterThan(0);
    observer.disconnect();
    host.remove();
  });

  it("every / poll delegate to setInterval and stop() clears the timer", () => {
    vi.useFakeTimers();
    const handler = vi.fn();
    const before = DOM_WATCH_API.stats().timerCount;
    const timer = DOM_WATCH_API.every(100, handler);
    const polled = DOM_WATCH_API.poll(handler, 100);
    expect(DOM_WATCH_API.stats().timerCount).toBe(before + 2);
    vi.advanceTimersByTime(250);
    expect(handler).toHaveBeenCalledTimes(4);
    timer.stop();
    polled.stop();
    vi.advanceTimersByTime(500);
    expect(handler).toHaveBeenCalledTimes(4);
    expect(DOM_WATCH_API.stats().timerCount).toBe(before);
  });

  it("every honours pauseWhenHidden", () => {
    vi.useFakeTimers();
    const handler = vi.fn();
    const hidden = vi.spyOn(document, "hidden", "get").mockReturnValue(true);
    const timer = DOM_WATCH_API.every(100, handler, { pauseWhenHidden: true });
    vi.advanceTimersByTime(300);
    expect(handler).not.toHaveBeenCalled();
    hidden.mockReturnValue(false);
    vi.advanceTimersByTime(100);
    expect(handler).toHaveBeenCalledTimes(1);
    timer.stop();
    hidden.mockRestore();
  });

  it("watch batches mutations and only calls back while the selector matches", async () => {
    const calls: number[] = [];
    const handle = DOM_WATCH_API.watch(".k6-dom-watch-probe", (nodes) => calls.push(nodes.length));
    const probe = document.createElement("div");
    probe.className = "k6-dom-watch-probe";
    document.body.append(probe);
    await sleep(50);
    expect(calls.at(-1)).toBe(1);
    const count = calls.length;
    probe.remove();
    document.body.append(document.createElement("i"));
    await sleep(50);
    expect(calls).toHaveLength(count);
    handle.disconnect();
  });
});
