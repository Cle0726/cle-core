// @vitest-environment jsdom

// K6 metre-fav boot: legacy coexistence and the `Pinkie.metre.fav` publishing contract
// (matches legacy laolao-metre-fav.js, which owns `window.Pinkie.metre.fav`).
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

function metreOf(target: MetreFavTarget): Record<string, unknown> {
  return pinkieOf(target).metre as Record<string, unknown>;
}

function hasMetreFav(target: MetreFavTarget): boolean {
  const metre = pinkieOf(target)?.metre;
  return typeof metre === "object" && metre !== null && Object.hasOwn(metre, "fav");
}

function hasTopLevelFav(target: MetreFavTarget): boolean {
  const pinkie = pinkieOf(target);
  return typeof pinkie === "object" && pinkie !== null && Object.hasOwn(pinkie, "fav");
}

describe("startMetreFav", () => {
  it("stays inert when a legacy Pinkie.metre.fav already exists", () => {
    const legacyStub = {};
    const watch = vi.fn();
    const target = makeTarget({ Pinkie: { metre: { fav: legacyStub }, domWatch: { watch } } });
    expect(startMetreFav(target)).toBeNull();
    expect(metreOf(target).fav).toBe(legacyStub);
    expect(hasTopLevelFav(target)).toBe(false);
    expect(watch).not.toHaveBeenCalled();
  });

  it("stays inert without a domWatch when a legacy Pinkie.metre.fav already exists", () => {
    const legacyStub = {};
    const target = makeTarget({ Pinkie: { metre: { fav: legacyStub } } });
    expect(startMetreFav(target)).toBeNull();
    expect(metreOf(target).fav).toBe(legacyStub);
    expect(hasTopLevelFav(target)).toBe(false);
  });

  it.each(["pinkie", 7, true])("stays inert when Pinkie is the primitive %s", (value) => {
    const target = makeTarget({ Pinkie: value });
    expect(startMetreFav(target)).toBeNull();
    expect(target.Pinkie).toBe(value);
  });

  it("publishes the Pinkie.metre.fav bridge and subscribes through Pinkie.domWatch", () => {
    const watch = vi.fn();
    const pinkie = { domWatch: { watch } };
    const target = makeTarget({ Pinkie: pinkie });
    const boot = startMetreFav(target);
    expect(boot).not.toBeNull();
    expect(target.Pinkie).toBe(pinkie);
    expect(hasTopLevelFav(target)).toBe(false);

    const fav = metreOf(target).fav as Record<string, unknown>;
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

  it("creates Pinkie and Pinkie.metre when Pinkie is missing", () => {
    const target = makeTarget();
    const boot = startMetreFav(target);
    expect(metreOf(target).fav).toBe(boot?.bridge);
    expect(hasTopLevelFav(target)).toBe(false);
    boot?.dispose();
  });

  it("creates Pinkie.metre when Pinkie exists without it", () => {
    const pinkie = {};
    const target = makeTarget({ Pinkie: pinkie });
    const boot = startMetreFav(target);
    expect(target.Pinkie).toBe(pinkie);
    expect(metreOf(target).fav).toBe(boot?.bridge);
    expect(hasTopLevelFav(target)).toBe(false);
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

  it("dispose clears Pinkie.metre.fav only while it still owns the reference", () => {
    const owned = makeTarget();
    startMetreFav(owned)?.dispose();
    expect(hasMetreFav(owned)).toBe(false);
    expect(hasTopLevelFav(owned)).toBe(false);

    const replaced = makeTarget();
    const boot = startMetreFav(replaced);
    const other = {};
    metreOf(replaced).fav = other;
    boot?.dispose();
    expect(metreOf(replaced).fav).toBe(other);
    expect(hasTopLevelFav(replaced)).toBe(false);
  });
});

describe("installMetreFav", () => {
  it("defers to DOMContentLoaded while loading, so a legacy Pinkie.metre.fav claimed first wins", () => {
    const doc = makeDoc("loading");
    const target = makeTarget({ document: doc, Pinkie: {} });
    const cleanup = installMetreFav(target);
    expect(hasMetreFav(target)).toBe(false);

    const legacyStub = {};
    pinkieOf(target).metre = { fav: legacyStub };
    doc.dispatchEvent(new Event("DOMContentLoaded"));
    expect(metreOf(target).fav).toBe(legacyStub);
    cleanup();
    expect(metreOf(target).fav).toBe(legacyStub);
    expect(hasTopLevelFav(target)).toBe(false);
  });

  it("starts at DOMContentLoaded when nothing else claimed Pinkie.metre.fav", () => {
    const doc = makeDoc("loading");
    const target = makeTarget({ document: doc, Pinkie: {} });
    const cleanup = installMetreFav(target);
    doc.dispatchEvent(new Event("DOMContentLoaded"));
    expect((metreOf(target).fav as { KEY?: string } | undefined)?.KEY).toBe(KEY);
    expect(hasTopLevelFav(target)).toBe(false);
    cleanup();
  });

  it.each(["interactive", "complete"] as const)(
    "starts immediately when readyState is %s",
    (readyState) => {
      const target = makeTarget({ document: makeDoc(readyState) });
      const cleanup = installMetreFav(target);
      expect((metreOf(target).fav as { KEY?: string } | undefined)?.KEY).toBe(KEY);
      expect(hasTopLevelFav(target)).toBe(false);
      cleanup();
    },
  );

  it("cleanup cancels a pending DOMContentLoaded listener", () => {
    const doc = makeDoc("loading");
    const target = makeTarget({ document: doc, Pinkie: {} });
    installMetreFav(target)();
    doc.dispatchEvent(new Event("DOMContentLoaded"));
    expect(hasMetreFav(target)).toBe(false);
    expect(hasTopLevelFav(target)).toBe(false);
  });

  it("cleanup disposes an active boot", () => {
    const target = makeTarget({ document: makeDoc("complete") });
    const cleanup = installMetreFav(target);
    expect(hasMetreFav(target)).toBe(true);
    expect(hasTopLevelFav(target)).toBe(false);
    cleanup();
    expect(hasMetreFav(target)).toBe(false);
  });
});
