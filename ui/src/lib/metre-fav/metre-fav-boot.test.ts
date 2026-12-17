// @vitest-environment jsdom

// K6 metre-fav boot: legacy coexistence and the `Pinkie.metre.fav` publishing contract
// (matches legacy laolao-metre-fav.js, which owns `window.Pinkie.metre.fav`).
import { describe, expect, it, onTestFinished, vi } from "vitest";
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

describe("native favourite decorations", () => {
  function mount(legacyWatch = false) {
    const callbacks: Array<(nodes: Element[]) => void> = [];
    const disconnect = vi.fn();
    const watch = vi.fn((_selector: string, callback: (nodes: Element[]) => void) => {
      callbacks.push(callback);
      return legacyWatch ? undefined : { disconnect };
    });
    const root = document.documentElement;
    const mode = root.getAttribute("data-laolao-mode");
    root.setAttribute("data-laolao-mode", "metre");
    const menu = document.createElement("div");
    menu.className = "pk-eng-menu";
    menu.dataset.engine = "Synthetic";
    menu.innerHTML = `<div class="pk-eng-menu__body">
      <button class="pk-eng-menu__back">‹ 换引擎</button>
      <button class="pk-eng-menu__item" role="menuitemradio"><span class="pk-eng-menu__note">a</span></button>
      <button class="pk-eng-menu__item" role="menuitemradio"><span class="pk-eng-menu__note">b</span></button>
    </div>`;
    document.body.append(menu);
    const boot = startMetreFav(makeTarget({ Pinkie: { domWatch: { watch } } }))!;
    onTestFinished(() => {
      boot.dispose();
      menu.remove();
      if (mode === null) {
        root.removeAttribute("data-laolao-mode");
      } else {
        root.setAttribute("data-laolao-mode", mode);
      }
    });
    const item = menu.querySelector<HTMLButtonElement>(".pk-eng-menu__item")!;
    return { boot, menu, item, callbacks, disconnect, watch };
  }

  it.each([false, true])("keeps focus on the same model after wrapping (reorder: %s)", (sort) => {
    const { boot, menu, item, callbacks } = mount();
    if (sort) {
      boot.bridge.toggle("Synthetic/b");
    }
    const select = vi.fn();
    item.addEventListener("click", select);
    item.focus();
    callbacks[0]!([menu]);
    expect(document.activeElement).toBe(item);
    expect(menu.querySelector(".pk-eng-menu__item")?.textContent).toBe(sort ? "b" : "a");
    const star = item.nextElementSibling as HTMLButtonElement;
    star.focus();
    star.click();
    callbacks[0]!([menu]);
    expect(document.activeElement).toBe(star);
    expect(star.getAttribute("aria-pressed")).toBe("true");
    expect(menu.querySelectorAll(".pk-fav-star")).toHaveLength(2);
    expect(select).not.toHaveBeenCalled();
  });

  it.each(["before", "during", "mode change"])("respects focus changes: %s", (when) => {
    const { menu, item, callbacks } = mount();
    const back = menu.querySelector<HTMLButtonElement>(".pk-eng-menu__back")!;
    if (when === "before") {
      back.focus();
    } else {
      item.focus();
      const replace = item.replaceWith.bind(item);
      vi.spyOn(item, "replaceWith").mockImplementationOnce((...nodes) => {
        replace(...nodes);
        if (when === "mode change") {
          document.documentElement.setAttribute("data-laolao-mode", "classic");
        } else {
          back.focus();
        }
      });
    }
    callbacks[0]!([menu]);
    expect(document.activeElement).toBe(when === "mode change" ? document.body : back);
  });

  it("subscribes only once and disconnects once on disposal", () => {
    const { boot, callbacks, disconnect } = mount();
    boot.api.attach();
    expect(callbacks).toHaveLength(1);
    boot.dispose();
    boot.dispose();
    expect(disconnect).toHaveBeenCalledOnce();
  });

  it("disconnects a handle returned after a synchronous detach", () => {
    const { boot, watch, disconnect } = mount();
    boot.api.detach();
    watch.mockImplementationOnce(() => {
      boot.api.detach();
      return { disconnect };
    });
    boot.api.attach();
    expect(disconnect).toHaveBeenCalledTimes(2);
  });

  it.each([false, true])(
    "does not refocus from a batch detached on blur (reattach: %s)",
    (again) => {
      const { boot, menu, item, callbacks, disconnect } = mount();
      const next = menu.cloneNode(true) as HTMLElement;
      menu.after(next);
      onTestFinished(() => next.remove());
      item.focus();
      item.addEventListener(
        "blur",
        () => {
          boot.api.detach();
          if (again) {
            boot.api.attach();
          }
        },
        { once: true },
      );
      // Chromium blurs the removed button synchronously; jsdom may skip the event.
      const replace = item.replaceWith.bind(item);
      vi.spyOn(item, "replaceWith").mockImplementationOnce((...nodes) => {
        item.blur();
        replace(...nodes);
      });
      callbacks[0]!([menu, next]);
      expect(disconnect).toHaveBeenCalledOnce();
      expect(document.activeElement).toBe(document.body);
      expect(next.querySelector(".pk-fav-star")).toBeNull();
      if (again) {
        const other = next.querySelector<HTMLButtonElement>(".pk-eng-menu__item")!;
        other.focus();
        callbacks[1]!([next]);
        expect(document.activeElement).toBe(other);
      }
    },
  );

  it("keeps direct bridge decoration independent of a watch subscription", () => {
    const { boot, menu, item } = mount();
    boot.api.detach();
    item.focus();
    boot.bridge.decorate(menu);
    expect(document.activeElement).toBe(item);
  });

  it.each([false, true])("ignores stale batches across detach/attach (legacy: %s)", (legacy) => {
    const { boot, menu, callbacks, disconnect } = mount(legacy);
    boot.api.detach();
    callbacks[0]!([menu]);
    expect(menu.querySelector(".pk-fav-star")).toBeNull();
    boot.api.attach();
    callbacks[0]!([menu]);
    expect(menu.querySelector(".pk-fav-star")).toBeNull();
    callbacks[1]!([menu]);
    expect(menu.querySelectorAll(".pk-fav-star")).toHaveLength(2);
    boot.dispose();
    expect(disconnect).toHaveBeenCalledTimes(legacy ? 0 : 2);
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
