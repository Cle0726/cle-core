// @vitest-environment jsdom

// K6 metre-fav boot: legacy coexistence and the `Pinkie.fav` publishing contract.
import { describe, expect, it, vi } from "vitest";
import { installMetreFav, startMetreFav, type MetreFavTarget } from "./metre-fav-boot.ts";
import { KEY, type MetreFavStorage } from "./metre-fav.ts";

const WATCH_SELECTOR = ".pk-eng-menu, [data-pinkie-picker-surface]";

function memoryStorage(): MetreFavStorage & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return {
    data,
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => {
      data.set(key, value);
    },
  };
}

function makeDoc(readyState: DocumentReadyState): Document {
  const doc = document.implementation.createHTMLDocument("metre-fav");
  Object.defineProperty(doc, "readyState", { configurable: true, value: readyState });
  return doc;
}

function makeTarget(extra: Partial<MetreFavTarget> = {}): MetreFavTarget {
  return { document, localStorage: memoryStorage(), ...extra };
}

function pinkieOf(target: MetreFavTarget): Record<string, unknown> {
  return target.Pinkie as Record<string, unknown>;
}

describe("startMetreFav", () => {
  it("stays inert when a legacy Pinkie.fav already exists", () => {
    const legacy = {};
    const watch = vi.fn();
    const target = makeTarget({ Pinkie: { fav: legacy, domWatch: { watch } } });
    expect(startMetreFav(target)).toBeNull();
    expect(pinkieOf(target).fav).toBe(legacy);
    expect(watch).not.toHaveBeenCalled();
  });

  it.each(["pinkie", 7, true])("stays inert when Pinkie is the primitive %s", (value) => {
    const target = makeTarget({ Pinkie: value });
    expect(startMetreFav(target)).toBeNull();
    expect(target.Pinkie).toBe(value);
  });

  it("publishes the Pinkie.fav bridge and subscribes through Pinkie.domWatch", () => {
    const watch = vi.fn();
    const pinkie = { domWatch: { watch } };
    const target = makeTarget({ Pinkie: pinkie });
    const boot = startMetreFav(target);
    expect(boot).not.toBeNull();
    expect(target.Pinkie).toBe(pinkie);

    const fav = pinkieOf(target).fav as Record<string, unknown>;
    expect(fav).toBe(boot?.bridge);
    expect(Object.keys(fav)).toEqual([
      "KEY",
      "read",
      "toggle",
      "decorate",
      "pickerFavs",
      "decoratePicker",
    ]);
    expect(fav.KEY).toBe(KEY);
    for (const method of ["read", "toggle", "decorate", "pickerFavs", "decoratePicker"] as const) {
      expect(fav[method]).toBe(boot?.api[method]);
    }

    expect(watch).toHaveBeenCalledOnce();
    expect(watch).toHaveBeenCalledWith(WATCH_SELECTOR, expect.any(Function), {
      immediate: true,
    });
    boot?.dispose();
  });

  it("creates Pinkie when it is missing", () => {
    const target = makeTarget();
    const boot = startMetreFav(target);
    expect(pinkieOf(target).fav).toBe(boot?.bridge);
    boot?.dispose();
  });

  it("toggles and reads favourites persisted in localStorage", () => {
    const storage = memoryStorage();
    const target = makeTarget({ localStorage: storage });
    const boot = startMetreFav(target);
    const bridge = boot?.bridge;

    expect(bridge?.read()).toEqual([]);
    expect(bridge?.toggle("Claude/opus")).toBe(true);
    expect(bridge?.toggle("picker:claude-sonnet")).toBe(true);
    expect(bridge?.read()).toEqual(["picker:claude-sonnet", "Claude/opus"]);
    expect(JSON.parse(storage.data.get(KEY) ?? "null")).toEqual([
      "picker:claude-sonnet",
      "Claude/opus",
    ]);

    expect(bridge?.toggle("Claude/opus")).toBe(false);
    expect(bridge?.read()).toEqual(["picker:claude-sonnet"]);
    boot?.dispose();
  });

  it("survives a throwing localStorage getter by running without persistence", () => {
    const target = makeTarget();
    Object.defineProperty(target, "localStorage", {
      configurable: true,
      get() {
        throw new Error("SecurityError");
      },
    });
    const boot = startMetreFav(target);
    expect(boot).not.toBeNull();
    expect(boot?.bridge.toggle("Claude/opus")).toBe(true);
    expect(boot?.bridge.read()).toEqual([]);
    boot?.dispose();
  });

  it("dispose clears Pinkie.fav only while it still owns the reference", () => {
    const owned = makeTarget();
    startMetreFav(owned)?.dispose();
    expect(Object.hasOwn(pinkieOf(owned), "fav")).toBe(false);

    const replaced = makeTarget();
    const boot = startMetreFav(replaced);
    const other = {};
    pinkieOf(replaced).fav = other;
    boot?.dispose();
    expect(pinkieOf(replaced).fav).toBe(other);
  });
});

describe("installMetreFav", () => {
  it("defers to DOMContentLoaded while loading, so a legacy Pinkie.fav claimed first wins", () => {
    const doc = makeDoc("loading");
    const target = makeTarget({ document: doc, Pinkie: {} });
    const cleanup = installMetreFav(target);
    expect(Object.hasOwn(pinkieOf(target), "fav")).toBe(false);

    const legacy = {};
    pinkieOf(target).fav = legacy;
    doc.dispatchEvent(new Event("DOMContentLoaded"));
    expect(pinkieOf(target).fav).toBe(legacy);
    cleanup();
    expect(pinkieOf(target).fav).toBe(legacy);
  });

  it("starts at DOMContentLoaded when nothing else claimed Pinkie.fav", () => {
    const doc = makeDoc("loading");
    const target = makeTarget({ document: doc, Pinkie: {} });
    const cleanup = installMetreFav(target);
    doc.dispatchEvent(new Event("DOMContentLoaded"));
    expect((pinkieOf(target).fav as { KEY?: string } | undefined)?.KEY).toBe(KEY);
    cleanup();
  });

  it.each(["interactive", "complete"] as const)(
    "starts immediately when readyState is %s",
    (readyState) => {
      const target = makeTarget({ document: makeDoc(readyState) });
      const cleanup = installMetreFav(target);
      expect((pinkieOf(target).fav as { KEY?: string } | undefined)?.KEY).toBe(KEY);
      cleanup();
    },
  );

  it("cleanup cancels a pending DOMContentLoaded listener", () => {
    const doc = makeDoc("loading");
    const target = makeTarget({ document: doc, Pinkie: {} });
    installMetreFav(target)();
    doc.dispatchEvent(new Event("DOMContentLoaded"));
    expect(Object.hasOwn(pinkieOf(target), "fav")).toBe(false);
  });

  it("cleanup disposes an active boot", () => {
    const target = makeTarget({ document: makeDoc("complete") });
    const cleanup = installMetreFav(target);
    expect(Object.hasOwn(pinkieOf(target), "fav")).toBe(true);
    cleanup();
    expect(Object.hasOwn(pinkieOf(target), "fav")).toBe(false);
  });
});
