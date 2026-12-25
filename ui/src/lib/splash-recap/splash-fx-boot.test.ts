// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { installSplashFx, type SplashFxBootRoot } from "./splash-fx-boot.ts";
import {
  createBrowserSplashFxEnv,
  getSplashFxAssetUrls,
  mountSplashFx,
  type SplashFxEnv,
  type SplashFxHandle,
} from "./splash-fx.ts";

// With the UI suite's non-isolated workers, another boot test may already
// have imported the real dependencies. Resolve this fixture's static imports
// against the partial mock instead of the earlier module instance.
vi.hoisted(() => {
  vi.resetModules();
});

// Pass-through partial mock: every export keeps its real behaviour unless a
// test queues a one-off return value, so real-module tests are unaffected.
vi.mock("./splash-fx.ts", async () => {
  const actual = await vi.importActual<typeof import("./splash-fx.ts")>("./splash-fx.ts");
  return {
    ...actual,
    createBrowserSplashFxEnv: vi.fn(actual.createBrowserSplashFxEnv),
    mountSplashFx: vi.fn(actual.mountSplashFx),
  };
});

const TEST_KEY = "_test";
const ASSET_HOOK = "__pinkieAsset";
const SPLASH_FX_STORAGE_KEY = "laolao:splash-fx";
const REDUCED_MOTION_QUERY = "(prefers-reduced-motion: reduce)";
const ASSET_KEYS = ["image", "mask", "plate", "plateSoft", "charSoft"];

interface FakeRootOptions {
  splashFx?: string | null;
  reducedMotion?: boolean;
}

function makeRoot(options: FakeRootOptions = {}): SplashFxBootRoot {
  const noop = (): undefined => undefined;
  const glStub = {
    getExtension: () => null,
    getParameter: () => null,
  };
  const canvas = {
    width: 0,
    height: 0,
    style: {},
    getContext: (type: string) =>
      type === "webgl" || type === "webgl2" || type === "experimental-webgl" ? glStub : null,
  };
  const document = {
    createElement: (tag: string) => (tag === "canvas" ? canvas : { style: {} }),
    documentElement: { style: {} },
    body: { style: {} },
  } as unknown as Document;
  return {
    document,
    localStorage: {
      getItem: (key: string) => (key === SPLASH_FX_STORAGE_KEY ? (options.splashFx ?? null) : null),
      setItem: noop,
      removeItem: noop,
    },
    matchMedia: (query: string) => ({
      matches: query === REDUCED_MOTION_QUERY && options.reducedMotion === true,
      media: query,
      onchange: null,
      addEventListener: noop,
      removeEventListener: noop,
      addListener: noop,
      removeListener: noop,
      dispatchEvent: () => false,
    }),
    devicePixelRatio: 1,
    requestAnimationFrame: () => 0,
    cancelAnimationFrame: noop,
    setTimeout,
    clearTimeout,
  };
}

function makeHost(): HTMLElement {
  return {
    style: {},
    appendChild: (child: unknown) => child,
    removeChild: (child: unknown) => child,
  } as unknown as HTMLElement;
}

function mustInstall(root: SplashFxBootRoot) {
  const api = installSplashFx(root);
  if (!api) {
    throw new Error("expected installSplashFx to install the API");
  }
  return api;
}

afterEach(() => {
  vi.clearAllMocks();
});

describe("installSplashFx", () => {
  it("publishes PinkieSplashFx with the legacy API surface and constants", () => {
    const root = makeRoot();
    const api = mustInstall(root);

    expect(root.PinkieSplashFx).toBe(api);
    expect(typeof api.supported).toBe("function");
    expect(typeof api.play).toBe("function");
    expect(typeof api.assetUrls).toBe("function");

    const meta = api[TEST_KEY];
    expect(meta.ANCHOR).toEqual([0.6, 0.92]);
    expect(meta.FACE).toEqual([0.56, 0.6]);
    expect(meta.MUST).toEqual([0.566, 0.69, 0.062, 0.034]);
    expect(meta.timings).toEqual({
      FINISH: 380,
      EXIT_DELAY: 260,
      CHARGE: 420,
      IMPACT: 330,
      HOLE: 560,
      OPENING: 1250,
    });
  });

  it("stays inert when a legacy PinkieSplashFx already owns the global", () => {
    const legacyPlay = vi.fn();
    const legacy = { legacy: true, play: legacyPlay };
    const root = makeRoot();
    root.PinkieSplashFx = legacy;

    expect(installSplashFx(root)).toBeNull();
    expect(root.PinkieSplashFx).toBe(legacy);
    expect(legacy).toEqual({ legacy: true, play: legacyPlay });
    expect(legacyPlay).not.toHaveBeenCalled();
  });

  it("is idempotent and keeps the first installed instance", () => {
    const root = makeRoot();
    const first = mustInstall(root);

    expect(installSplashFx(root)).toBeNull();
    expect(root.PinkieSplashFx).toBe(first);
  });
});

describe("assetUrls", () => {
  it("returns the five default splash asset URLs", () => {
    const api = mustInstall(makeRoot());
    const urls = api.assetUrls();

    expect(new Set(Object.keys(urls))).toEqual(new Set(ASSET_KEYS));
    expect(urls.image).toBe("/laolao-splash.png");
    expect(urls.plate).toBe("/laolao-splash-plate.webp");
    expect(urls.plateSoft).toBe("/laolao-splash-plate-soft.png");
    expect(urls).toEqual(getSplashFxAssetUrls(undefined));
  });

  it("delegates to a custom asset resolver when one is provided", () => {
    const root = makeRoot();
    const resolver = vi.fn((path: string) => `https://cdn.test/${path}`);
    root[ASSET_HOOK] = resolver;
    const api = mustInstall(root);

    const urls = api.assetUrls();

    expect(resolver).toHaveBeenCalled();
    expect(urls.image).toBe("/laolao-splash.png");
    for (const url of [urls.mask, urls.plate, urls.plateSoft, urls.charSoft]) {
      expect(url.startsWith("https://cdn.test/")).toBe(true);
    }
  });

  it("ignores a non-function asset hook", () => {
    const root = makeRoot();
    root[ASSET_HOOK] = "not-a-function";
    const api = mustInstall(root);

    expect(api.assetUrls()).toEqual(getSplashFxAssetUrls(undefined));
  });
});

describe("supported", () => {
  it.each([true, false])("probes WebGL once per document (available=%s)", (available) => {
    const preferences: FakeRootOptions = { reducedMotion: true };
    const root = makeRoot(preferences);
    const canvas = root.document!.createElement("canvas");
    const probe = vi.spyOn(canvas, "getContext");
    if (!available) {
      probe.mockReturnValue(null);
    }
    const api = mustInstall(root);

    expect(api.supported()).toBe(false);
    expect(probe).not.toHaveBeenCalled();
    preferences.reducedMotion = false;
    expect([api.supported(), api.supported(), api.supported()]).toEqual([
      available,
      available,
      available,
    ]);
    expect(probe.mock.calls).toEqual([["webgl"]]);

    preferences.splashFx = "off";
    expect(api.supported()).toBe(false);
    preferences.splashFx = null;
    expect(api.supported()).toBe(available);
    expect(probe).toHaveBeenCalledTimes(1);
  });

  it("returns false when document is missing", () => {
    const root = makeRoot();
    delete root.document;
    const api = mustInstall(root);

    expect(api.supported()).toBe(false);
    expect(createBrowserSplashFxEnv).not.toHaveBeenCalled();
  });

  it("returns false when the laolao:splash-fx switch is off", () => {
    const root = makeRoot({ splashFx: "off" });
    const api = mustInstall(root);

    expect(api.supported()).toBe(false);
    expect(createBrowserSplashFxEnv).toHaveBeenCalledWith(root, root.document);
  });

  it("returns false when the user prefers reduced motion", () => {
    const root = makeRoot({ reducedMotion: true });
    const api = mustInstall(root);

    expect(api.supported()).toBe(false);
    expect(createBrowserSplashFxEnv).toHaveBeenCalledWith(root, root.document);
  });
});

describe("play", () => {
  it("returns null without a host", () => {
    const api = mustInstall(makeRoot());

    expect(api.play()).toBeNull();
    expect(api.play({ host: null })).toBeNull();
    expect(mountSplashFx).not.toHaveBeenCalled();
  });

  it("returns null when document is missing", () => {
    const root = makeRoot();
    delete root.document;
    const api = mustInstall(root);

    expect(api.play({ host: makeHost() })).toBeNull();
    expect(mountSplashFx).not.toHaveBeenCalled();
  });

  it("returns null when the user prefers reduced motion", () => {
    const api = mustInstall(makeRoot({ reducedMotion: true }));

    expect(api.play({ host: makeHost() })).toBeNull();
  });

  it("returns null when the laolao:splash-fx switch is off", () => {
    const api = mustInstall(makeRoot({ splashFx: "off" }));

    expect(api.play({ host: makeHost() })).toBeNull();
  });

  it("returns null when mountSplashFx declines to mount", () => {
    const fakeEnv = {} as unknown as SplashFxEnv;
    vi.mocked(createBrowserSplashFxEnv).mockReturnValueOnce(fakeEnv);
    vi.mocked(mountSplashFx).mockReturnValueOnce(null);
    const api = mustInstall(makeRoot());

    expect(api.play({ host: makeHost() })).toBeNull();
    expect(mountSplashFx).toHaveBeenCalledTimes(1);
  });

  it("loads the actual splash texture URLs through the current asset resolver", async () => {
    const root = makeRoot();
    const api = mustInstall(root);
    // Install the asset hook late, as the native bridge may become available
    // between publishing the API and mounting the splash.
    const resolver = vi.fn((path: string) => `${path}?v=fixture-hash`);
    root[ASSET_HOOK] = resolver;
    const host = document.createElement("div");
    host.innerHTML = `
      <div class="laolao-splash__progress-shell">
        <div class="laolao-splash__progress-fill"></div>
      </div>
      <div class="laolao-splash__message"></div>`;
    const urls: string[] = [];
    const env = createBrowserSplashFxEnv(root as unknown as Window, root.document!);
    // Exercise the production mount/loadImage path: record src assignments
    // without using the network or requiring WebGL. Reject once assigned so the
    // production fallback settles and timer/listeners are cleaned up.
    vi.mocked(createBrowserSplashFxEnv).mockReturnValueOnce({
      ...env,
      window: { ...env.window, removeEventListener: () => {} },
      document: {
        ...env.document,
        createElement: (tag) => document.createElement(tag),
        createImageElement: () => {
          const image = new EventTarget() as HTMLImageElement;
          Object.defineProperty(image, "src", {
            set: (url: string) => {
              urls.push(url);
              queueMicrotask(() => image.dispatchEvent(new Event("error")));
            },
          });
          return image;
        },
      },
      canvas: { ...env.canvas, isWebglAvailable: () => true },
    });
    const handle = api.play({ host });
    expect(handle).not.toBeNull();
    await expect(handle!.ready).rejects.toThrow("load");
    expect(urls).toEqual([
      "/laolao-splash.png",
      "/laolao-splash-mask.png?v=fixture-hash",
      "/laolao-splash-plate.webp?v=fixture-hash",
      "/laolao-splash-plate-soft.png?v=fixture-hash",
      "/laolao-splash-char-soft.png?v=fixture-hash",
    ]);
    expect(resolver).toHaveBeenCalledTimes(4);
  });

  it("wraps the mounted handle and delegates ready/active/finish/abort", async () => {
    const fakeEnv = {} as unknown as SplashFxEnv;
    let active = true;
    const ready = Promise.resolve();
    const finish = vi.fn(async () => {
      active = false;
    });
    const dispose = vi.fn(() => {
      active = false;
    });
    const fakeHandle = {
      ready,
      get active() {
        return active;
      },
      finish,
      dispose,
    } as unknown as SplashFxHandle;
    vi.mocked(createBrowserSplashFxEnv).mockReturnValueOnce(fakeEnv);
    vi.mocked(mountSplashFx).mockReturnValueOnce(fakeHandle);

    const root = makeRoot();
    const api = mustInstall(root);
    const host = makeHost();
    const onImpact = vi.fn();

    const handle = api.play({ host, onImpact });
    if (!handle) {
      throw new Error("expected play() to return a handle");
    }

    expect(createBrowserSplashFxEnv).toHaveBeenCalledWith(root, root.document);
    expect(mountSplashFx).toHaveBeenCalledWith(fakeEnv, { host, onImpact });
    expect(handle.ready).toBe(ready);
    await expect(handle.ready).resolves.toBeUndefined();
    expect(handle.active).toBe(true);

    handle.abort();
    expect(dispose).toHaveBeenCalledTimes(1);
    expect(handle.active).toBe(false);

    active = true;
    await expect(handle.finish()).resolves.toBeUndefined();
    expect(finish).toHaveBeenCalledTimes(1);
    expect(handle.active).toBe(false);
    expect(onImpact).not.toHaveBeenCalled();
  });
});
