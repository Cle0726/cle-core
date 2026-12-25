import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi, type Mock } from "vitest";
import { installSplash, type SplashBootRoot } from "./splash-boot.ts";
import type { SplashMotion } from "./splash.ts";

const SPLASH_ID = "laolao-splash";
const CLEARED_EVENT = "laolao:splash-cleared";

type FakeMotion = {
  motion: SplashMotion;
  fn: (key: string) => Mock;
  accessed: Set<string>;
};

// Any method the controller reaches for becomes a spy, so the tests do not
// depend on the full `SplashMotion` surface.
function createFakeMotion(): FakeMotion {
  const fns = new Map<string, Mock>();
  const accessed = new Set<string>();
  const fn = (key: string): Mock => {
    let spy = fns.get(key);
    if (!spy) {
      // `stable` hands back a readiness check that the controller calls.
      spy = key === "stable" ? vi.fn((predicate: () => boolean) => () => predicate()) : vi.fn();
      fns.set(key, spy);
    }
    return spy;
  };
  const motion = new Proxy(
    {},
    {
      get: (_target, key) => {
        if (typeof key !== "string" || key === "then") {
          return undefined;
        }
        accessed.add(key);
        return fn(key);
      },
    },
  ) as unknown as SplashMotion;
  return { motion, fn, accessed };
}

type FakeRaf = {
  requestAnimationFrame: Mock;
  cancelAnimationFrame: Mock;
  pending: Map<number, ReturnType<typeof setTimeout>>;
};

function createFakeRaf(): FakeRaf {
  const pending = new Map<number, ReturnType<typeof setTimeout>>();
  let nextId = 0;
  const requestAnimationFrame = vi.fn((cb: FrameRequestCallback) => {
    nextId += 1;
    const id = nextId;
    pending.set(
      id,
      setTimeout(() => {
        pending.delete(id);
        cb(Date.now());
      }, 16),
    );
    return id;
  });
  const cancelAnimationFrame = vi.fn((id: number) => {
    const handle = pending.get(id);
    if (handle !== undefined) {
      clearTimeout(handle);
      pending.delete(id);
    }
  });
  return { requestAnimationFrame, cancelAnimationFrame, pending };
}

type FakeRootOptions = {
  url?: string;
  motion?: SplashMotion | null;
};

type FakeRoot = {
  root: SplashBootRoot;
  raf: FakeRaf;
  history: { replaceState: Mock; pushState: Mock; state: null };
  sessionStorage: { getItem: Mock; removeItem: Mock };
  localStorage: { getItem: Mock };
};

function createFakeRoot(options: FakeRootOptions = {}): FakeRoot {
  vi.useFakeTimers();
  const raf = createFakeRaf();
  const history = { replaceState: vi.fn(), pushState: vi.fn(), state: null };
  const sessionStorage = { getItem: vi.fn(() => null), removeItem: vi.fn() };
  const localStorage = { getItem: vi.fn(() => null) };
  const location = new URL(options.url ?? "http://localhost/chat") as unknown as Location;
  const root: SplashBootRoot = {
    document,
    location,
    history,
    sessionStorage,
    localStorage,
    navigator: globalThis.navigator,
    performance: globalThis.performance,
    CustomEvent: globalThis.CustomEvent,
    Event: globalThis.Event,
    setTimeout: globalThis.setTimeout.bind(globalThis),
    clearTimeout: globalThis.clearTimeout.bind(globalThis),
    setInterval: globalThis.setInterval.bind(globalThis),
    clearInterval: globalThis.clearInterval.bind(globalThis),
    requestAnimationFrame: raf.requestAnimationFrame,
    cancelAnimationFrame: raf.cancelAnimationFrame,
    addEventListener: window.addEventListener.bind(window),
    removeEventListener: window.removeEventListener.bind(window),
    dispatchEvent: window.dispatchEvent.bind(window),
    getComputedStyle: window.getComputedStyle.bind(window),
    matchMedia: vi.fn(() => ({
      matches: false,
      media: "",
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      addListener: vi.fn(),
      removeListener: vi.fn(),
    })),
  };
  if (options.motion !== null) {
    root.PinkieMotion = options.motion ?? createFakeMotion().motion;
  }
  return { root, raf, history, sessionStorage, localStorage };
}

function mountSplashDom(): HTMLElement {
  const splash = document.createElement("div");
  splash.id = SPLASH_ID;
  splash.className = "laolao-splash";
  const fill = document.createElement("div");
  fill.id = "laolao-splash-fill";
  const message = document.createElement("div");
  message.id = "laolao-splash-message";
  const percentage = document.createElement("span");
  percentage.id = "laolao-splash-percentage";
  splash.append(fill, message, percentage);
  document.body.append(splash);
  return splash;
}

const cleanups: Array<() => void> = [];

function collectClearedEvents(): Set<CustomEvent<unknown>> {
  const events = new Set<CustomEvent<unknown>>();
  const onCleared = (event: Event) => {
    events.add(event as CustomEvent<unknown>);
  };
  window.addEventListener(CLEARED_EVENT, onCleared);
  document.addEventListener(CLEARED_EVENT, onCleared);
  cleanups.push(() => {
    window.removeEventListener(CLEARED_EVENT, onCleared);
    document.removeEventListener(CLEARED_EVENT, onCleared);
  });
  return events;
}

afterEach(() => {
  while (cleanups.length > 0) {
    cleanups.pop()?.();
  }
  vi.clearAllTimers();
  vi.useRealTimers();
  vi.restoreAllMocks();
  document.body.innerHTML = "";
});

describe("installSplash", () => {
  it("stays inert in pure cle-core when #laolao-splash is absent", () => {
    const { root, raf } = createFakeRoot();
    expect(document.getElementById(SPLASH_ID)).toBeNull();
    expect(installSplash(root)).toBeNull();
    expect(raf.requestAnimationFrame).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("returns null when the root has no document", () => {
    expect(installSplash({})).toBeNull();
  });

  it("does not take over a splash already claimed by legacy laolao-splash.js", () => {
    const fake = createFakeMotion();
    const { root, raf } = createFakeRoot({ motion: fake.motion });
    const splash = mountSplashDom();
    splash.dataset.laolaoSplashController = "1";

    expect(installSplash(root)).toBeNull();
    expect(splash.dataset.laolaoSplashNative).toBeUndefined();
    expect(fake.accessed.size).toBe(0);
    expect(raf.requestAnimationFrame).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
    expect(document.getElementById(SPLASH_ID)).toBe(splash);
  });

  it("returns null cleanly when PinkieMotion is missing", () => {
    const { root, raf } = createFakeRoot({ motion: null });
    const splash = mountSplashDom();

    expect(() => installSplash(root)).not.toThrow();
    expect(installSplash(root)).toBeNull();
    expect(splash.dataset.laolaoSplashNative).toBeUndefined();
    expect(splash.dataset.laolaoSplashController).toBeUndefined();
    expect(raf.requestAnimationFrame).not.toHaveBeenCalled();
  });

  it("mounts the native controller, drives motion, and disposes cleanly", () => {
    const fake = createFakeMotion();
    const { root, raf } = createFakeRoot({ motion: fake.motion });
    const splash = mountSplashDom();

    const controller = installSplash(root);
    expect(controller).not.toBeNull();
    expect(splash.dataset.laolaoSplashController).toBe("1");
    expect(splash.dataset.laolaoSplashNative).toBe("1");

    vi.advanceTimersByTime(250);
    expect(fake.fn("progress")).toHaveBeenCalled();
    expect(fake.fn("text")).toHaveBeenCalled();

    // A second install must not create a competing controller.
    expect(installSplash(root)).toBeNull();

    expect(() => controller?.dispose()).not.toThrow();
    expect(raf.pending.size).toBe(0);
    expect(() => vi.advanceTimersByTime(10_000)).not.toThrow();
    expect(raf.pending.size).toBe(0);
  });

  it.each([
    ["reduced", 400],
    ["switch", 700],
    ["cold", 2600],
  ] as const)(
    "uses the %s minimum (%ims) even when decorative assets fail",
    async (kind, minimum) => {
      const fake = createFakeMotion();
      fake.fn("reduced").mockReturnValue(kind === "reduced");
      fake.fn("chatReady").mockReturnValue(true);
      fake.fn("modeAssets").mockResolvedValue(false);
      fake.fn("preload").mockRejectedValue(new Error("decorative image decode failed"));
      const { root } = createFakeRoot({
        motion: fake.motion,
        url: kind === "switch" ? "http://localhost/chat?laolao-switch=1" : "http://localhost/chat",
      });
      mountSplashDom();
      document.body.append(document.createElement("openclaw-app-shell"));
      const cleared = collectClearedEvents();
      const controller = installSplash(root);
      try {
        await vi.advanceTimersByTimeAsync(minimum - 1);
        expect(fake.fn("finishProgress")).not.toHaveBeenCalled();
        await vi.advanceTimersByTimeAsync(17);
        expect(fake.fn("finishProgress")).toHaveBeenCalledOnce();
        await vi.advanceTimersByTimeAsync(720);
        expect(cleared.size).toBe(1);
        expect(fake.fn("enter")).toHaveBeenCalledOnce();
      } finally {
        controller?.dispose();
      }
    },
  );

  it("falls back to the static exit when the active FX finish rejects", async () => {
    const fake = createFakeMotion();
    fake.fn("chatReady").mockReturnValue(true);
    const { root } = createFakeRoot({ motion: fake.motion });
    mountSplashDom();
    document.body.append(document.createElement("openclaw-app-shell"));
    const finish = vi.fn().mockRejectedValue(new Error("lost WebGL context"));
    const abort = vi.fn();
    root.PinkieSplashFx = {
      play: vi.fn(() => ({ active: true, ready: Promise.resolve(), finish, abort })),
    };
    const cleared = collectClearedEvents();
    const controller = installSplash(root);
    try {
      await vi.advanceTimersByTimeAsync(3400);
      expect(finish).toHaveBeenCalledOnce();
      expect(abort).toHaveBeenCalledOnce();
      expect(fake.fn("finishProgress")).toHaveBeenCalledOnce();
      expect(fake.fn("enter")).toHaveBeenCalledOnce();
      expect(cleared.size).toBe(1);
    } finally {
      controller?.dispose();
    }
  });

  it("does not enter or clear after disposal during an asynchronous exit", async () => {
    const fake = createFakeMotion();
    fake.fn("reduced").mockReturnValue(true);
    fake.fn("chatReady").mockReturnValue(true);
    let resolveProgress!: () => void;
    fake.fn("finishProgress").mockReturnValue(
      new Promise<void>((resolve) => {
        resolveProgress = resolve;
      }),
    );
    const { root } = createFakeRoot({ motion: fake.motion });
    const splash = mountSplashDom();
    document.body.append(document.createElement("openclaw-app-shell"));
    const cleared = collectClearedEvents();
    const controller = installSplash(root);
    await vi.advanceTimersByTimeAsync(420);
    expect(fake.fn("finishProgress")).toHaveBeenCalledOnce();
    controller?.dispose();
    resolveProgress();
    await vi.advanceTimersByTimeAsync(1000);
    expect(splash.isConnected).toBe(true);
    expect(fake.fn("enter")).not.toHaveBeenCalled();
    expect(cleared.size).toBe(0);
  });

  it.each([
    ["login", 5000, '<div class="login-gate__form"></div>'],
    ["unrecognized shell", 6500, "<openclaw-app-shell></openclaw-app-shell>"],
  ] as const)(
    "reveals %s at %ims without declaring a successful connection",
    async (_name, threshold, markup) => {
      const fake = createFakeMotion();
      fake.fn("reduced").mockReturnValue(true);
      const { root } = createFakeRoot({ motion: fake.motion });
      const splash = mountSplashDom();
      document.body.insertAdjacentHTML("beforeend", markup);
      const cleared = collectClearedEvents();
      const controller = installSplash(root);
      try {
        await vi.advanceTimersByTimeAsync(threshold - 1);
        expect(splash.isConnected).toBe(true);
        await vi.advanceTimersByTimeAsync(19);
        expect(splash.isConnected).toBe(false);
        expect(fake.fn("finishProgress")).not.toHaveBeenCalled();
        expect(fake.fn("enter")).not.toHaveBeenCalled();
        expect(cleared.size).toBe(1);
      } finally {
        controller?.dispose();
      }
    },
  );

  it("shows exactly one recovery row at 30000ms and unveils the page only on request", async () => {
    const fake = createFakeMotion();
    fake.fn("reduced").mockReturnValue(true);
    const { root } = createFakeRoot({ motion: fake.motion });
    const splash = mountSplashDom();
    splash.insertAdjacentHTML("beforeend", '<div class="laolao-splash__content"></div>');
    const cleared = collectClearedEvents();
    const controller = installSplash(root);
    try {
      await vi.advanceTimersByTimeAsync(29999);
      expect(splash.querySelector(".laolao-splash__recovery")).toBeNull();
      await vi.advanceTimersByTimeAsync(1);
      const row = splash.querySelector(".laolao-splash__recovery")!;
      expect(Array.from(row.querySelectorAll("button"), (b) => b.textContent)).toEqual([
        "重新连接",
        "查看当前页面",
      ]);
      expect(installSplash(root)).toBeNull();
      await vi.advanceTimersByTimeAsync(30000);
      expect(splash.querySelectorAll(".laolao-splash__recovery")).toHaveLength(1);
      row.querySelectorAll("button")[1].click();
      await vi.advanceTimersByTimeAsync(5);
      expect(splash.isConnected).toBe(false);
      expect(cleared.size).toBe(1);
      expect(fake.fn("enter")).not.toHaveBeenCalled();
    } finally {
      controller?.dispose();
    }
  });

  it("clears the splash immediately on the docked fast-path", () => {
    const { root, history } = createFakeRoot({
      url: "http://localhost/chat?laolao-dock=1",
    });
    const cleared = collectClearedEvents();
    mountSplashDom();

    const controller = installSplash(root);
    vi.advanceTimersByTime(5_000);

    expect(document.getElementById(SPLASH_ID)).toBeNull();

    expect(history.replaceState).toHaveBeenCalled();
    const lastCall = history.replaceState.mock.calls.at(-1);
    expect(String(lastCall?.[2])).not.toContain("laolao-dock");

    const details = [...cleared].map((event) => event.detail);
    expect(details).toContainEqual(expect.objectContaining({ docked: true }));

    controller?.dispose();
  });

  it("clears the parser splash for the docked route before motion or storage are available", () => {
    const { root, history, raf } = createFakeRoot({
      url: "http://localhost/chat?session=agent%3Ametre%3Afixture&laolao-dock=1#view",
      motion: null,
    });
    const cleared = collectClearedEvents();
    const shell = mountSplashDom();
    const blockedStorage = vi.fn(() => {
      throw new DOMException("Storage is unavailable", "SecurityError");
    });
    Object.defineProperty(root, "sessionStorage", { get: blockedStorage });
    Object.defineProperty(root, "localStorage", { get: blockedStorage });

    expect(installSplash(root)).not.toBeNull();
    expect(shell.isConnected).toBe(false);
    expect(history.replaceState).toHaveBeenCalledExactlyOnceWith(
      null,
      "",
      "http://localhost/chat?session=agent%3Ametre%3Afixture#view",
    );
    expect([...cleared].map((event) => event.detail)).toEqual([{ docked: true }]);
    expect(blockedStorage).not.toHaveBeenCalled();
    expect(raf.requestAnimationFrame).not.toHaveBeenCalled();
    expect(installSplash(root)).toBeNull();
    expect(cleared.size).toBe(1);
  });

  it("does not take the docked parser shell away from an existing legacy owner", () => {
    const { root, history } = createFakeRoot({
      url: "http://localhost/chat?laolao-dock=1",
      motion: null,
    });
    const shell = mountSplashDom();
    shell.dataset.laolaoSplashController = "1";
    const cleared = collectClearedEvents();
    expect(installSplash(root)).toBeNull();
    expect(shell.isConnected).toBe(true);
    expect(history.replaceState).not.toHaveBeenCalled();
    expect(cleared.size).toBe(0);
  });

  it("defers mounting until DOMContentLoaded while the document is loading", () => {
    const fake = createFakeMotion();
    const { root } = createFakeRoot({ motion: fake.motion });
    const readyState = vi.spyOn(document, "readyState", "get").mockReturnValue("loading");
    const addListener = vi.spyOn(document, "addEventListener");

    expect(installSplash(root)).toBeNull();
    const domReadyCalls = addListener.mock.calls.filter(([type]) => type === "DOMContentLoaded");
    expect(domReadyCalls).toHaveLength(1);
    expect(domReadyCalls[0]?.[2]).toEqual({ once: true });

    // The parser reaches the splash markup right before DOMContentLoaded.
    const splash = mountSplashDom();
    expect(splash.dataset.laolaoSplashNative).toBeUndefined();
    readyState.mockReturnValue("interactive");
    document.dispatchEvent(new Event("DOMContentLoaded"));

    expect(splash.dataset.laolaoSplashController).toBe("1");
    expect(splash.dataset.laolaoSplashNative).toBe("1");

    // `once: true` — a stray second event must not mount another controller.
    splash.dataset.laolaoSplashNative = "probe";
    document.dispatchEvent(new Event("DOMContentLoaded"));
    expect(splash.dataset.laolaoSplashNative).toBe("probe");
  });

  it("does not register a DOMContentLoaded listener when the document is already parsed", () => {
    const { root } = createFakeRoot();
    const addListener = vi.spyOn(document, "addEventListener");

    expect(installSplash(root)).toBeNull();
    expect(addListener.mock.calls.some(([type]) => type === "DOMContentLoaded")).toBe(false);
  });

  it("renders the metre brand mark from root.__pinkieMetreBrand in metre mode", () => {
    const METRE_BRAND_KEY = "__pinkieMetreBrand";
    const fake = createFakeMotion();
    const { root } = createFakeRoot({ motion: fake.motion });
    const mark = vi.fn(() => "<svg data-test-brand></svg>");
    const brandedRoot = Object.assign(root, {
      [METRE_BRAND_KEY]: { mark },
      localStorage: {
        getItem: (k: string) => (k === "laolao:active-mode" ? "metre" : null),
      },
    }) as SplashBootRoot;
    document.documentElement.setAttribute("data-laolao-mode", "metre");
    try {
      const splash = mountSplashDom();
      if (!splash.querySelector(".laolao-splash__content")) {
        const content = document.createElement("div");
        content.className = "laolao-splash__content";
        splash.append(content);
      }
      const controller = installSplash(brandedRoot);
      expect(controller).not.toBeNull();
      vi.advanceTimersByTime(250);

      expect(mark).toHaveBeenCalledWith({ title: "" });
      expect(splash.querySelector(".laolao-splash__metre-mark [data-test-brand]")).not.toBeNull();

      controller?.dispose();
    } finally {
      document.documentElement.removeAttribute("data-laolao-mode");
      document.documentElement.removeAttribute("data-laolao-splash-metre");
    }
  });
});

function extractBlock(source: string, start: number): string {
  const open = source.indexOf("{", start);
  if (open < 0) {
    return "";
  }
  let depth = 0;
  for (let i = open; i < source.length; i += 1) {
    if (source[i] === "{") {
      depth += 1;
    } else if (source[i] === "}") {
      depth -= 1;
      if (depth === 0) {
        return source.slice(start, i + 1);
      }
    }
  }
  return source.slice(start);
}

describe("splash.css guardrails", () => {
  function resolveSplashCss(): string {
    const fromRepoRoot = path.resolve(process.cwd(), "ui/src/styles/boot/748-splash.css");
    if (fs.existsSync(fromRepoRoot)) {
      return fromRepoRoot;
    }
    return path.resolve(process.cwd(), "src/styles/boot/748-splash.css");
  }

  const css = fs.readFileSync(resolveSplashCss(), "utf8");

  it("never uses !important", () => {
    expect(css).not.toContain("!important");
  });

  it("uses root-relative splash asset URLs", () => {
    expect(css).not.toContain('url("./');
    expect(css).not.toMatch(/url\(\s*["']?\.\.?\//);
    const urls = [...css.matchAll(/url\(\s*["']?([^"')]+)["']?\s*\)/g)].map((match) => match[1]);
    for (const url of urls) {
      expect(url.startsWith("/") || url.startsWith("data:")).toBe(true);
    }
  });

  it("defines the base and leaving splash rules", () => {
    expect(css).toMatch(/\.laolao-splash\s*[{,]/);
    expect(css).toContain(".laolao-splash.is-leaving");
  });

  it("overrides progress animations under reduced motion without !important", () => {
    expect(css).not.toMatch(/!\s*important/i);

    const fxIndex = css.indexOf(".laolao-splash--fx .laolao-splash__progress-fill::before");
    expect(fxIndex).toBeGreaterThanOrEqual(0);

    const reducedMotion = [
      ...css.matchAll(/@media\s*\(\s*prefers-reduced-motion\s*:\s*reduce\s*\)/g),
    ].find((match) => (match.index ?? -1) > fxIndex);
    expect(reducedMotion).toBeDefined();

    const block = extractBlock(css, reducedMotion?.index ?? 0);
    const inner = block.slice(block.indexOf("{") + 1, block.lastIndexOf("}"));
    const selectors = [...inner.matchAll(/([^{}]+)\{[^{}]*\}/g)]
      .flatMap((match) => (match[1] ?? "").split(","))
      .map((selector) => selector.trim())
      .filter((selector) => selector.includes(":not(#_sp1):not(#_sp2)"));

    expect(
      selectors.some(
        (selector) =>
          selector.includes(".laolao-splash__progress-fill") && !selector.includes("::before"),
      ),
    ).toBe(true);
    expect(
      selectors.some((selector) => /\.laolao-splash__progress-fill\S*::before/.test(selector)),
    ).toBe(true);
  });
});

describe("installSplash with a late PinkieMotion", () => {
  let restoreReadyState: (() => void) | undefined;

  // Restore explicitly so the getter spy never leaks under `isolate: false`.
  afterEach(() => {
    restoreReadyState?.();
    restoreReadyState = undefined;
  });

  it("mounts once PinkieMotion arrives by DOMContentLoaded and does not remount on load", () => {
    const { root } = createFakeRoot({ motion: null });
    const readyState = vi.spyOn(document, "readyState", "get").mockReturnValue("interactive");
    restoreReadyState = () => readyState.mockRestore();
    const splash = mountSplashDom();

    // A later `<script defer>` has not defined PinkieMotion yet.
    expect(() => installSplash(root)).not.toThrow();
    expect(splash.dataset.laolaoSplashNative).toBeUndefined();
    expect(splash.dataset.laolaoSplashController).toBeUndefined();

    // The deferred script runs, then the parser fires DOMContentLoaded.
    root.PinkieMotion = createFakeMotion().motion;
    document.dispatchEvent(new Event("DOMContentLoaded", { bubbles: true }));

    expect(splash.dataset.laolaoSplashController).toBe("1");
    expect(splash.dataset.laolaoSplashNative).toBe("1");

    // A later `load` must not mount a second controller.
    splash.dataset.laolaoSplashNative = "probe";
    window.dispatchEvent(new Event("load"));
    expect(splash.dataset.laolaoSplashNative).toBe("probe");
    expect(document.querySelectorAll(`#${SPLASH_ID}`)).toHaveLength(1);
  });
});
