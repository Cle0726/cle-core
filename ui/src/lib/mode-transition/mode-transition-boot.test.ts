/* @vitest-environment jsdom */
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installModeTransitionFx } from "./mode-transition-boot.ts";
import { keys, makeParticles, TRANSITION_MODES } from "./mode-transition-fx.ts";

const here = dirname(fileURLToPath(import.meta.url));

type Installed = NonNullable<ReturnType<typeof installModeTransitionFx>>;

type FxWindow = {
  PinkieModeTransitionFx?: unknown;
  __pinkieAsset?: (path: string) => string;
};

const fxWindow = (): FxWindow => window as unknown as FxWindow;

const EXPECTED_MODES = ["chat", "project", "thinking", "learning", "unrestricted"] as const;
const FX_SELECTOR = ".laolao-mode-transition--fx";
const CDN_PREFIX = "https://cdn.pinkie.test/";

let installed: Installed | null = null;
let matchMediaDescriptor: PropertyDescriptor | undefined;

function stubReducedMotion(reduced: boolean): void {
  const matchMedia = vi.fn((query: string): MediaQueryList => {
    const list = {
      matches: query.includes("prefers-reduced-motion") ? reduced : false,
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(() => false),
    };
    return list as unknown as MediaQueryList;
  });
  Object.defineProperty(window, "matchMedia", {
    configurable: true,
    writable: true,
    value: matchMedia,
  });
}

function disableWebGl(): void {
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(() => null);
}

function install(): Installed {
  const result = installModeTransitionFx({ win: window, doc: document });
  expect(result).not.toBeNull();
  if (!result) {
    throw new Error("installModeTransitionFx() unexpectedly returned null");
  }
  installed = result;
  return result;
}

function disposeInstalled(): void {
  const current = installed;
  installed = null;
  current?.dispose();
}

beforeEach(() => {
  document.body.innerHTML = "";
  matchMediaDescriptor = Object.getOwnPropertyDescriptor(window, "matchMedia");
  delete fxWindow().PinkieModeTransitionFx;
  delete fxWindow()["__pinkieAsset"];
  disableWebGl();
  stubReducedMotion(false);
});

afterEach(() => {
  disposeInstalled();
  const w = fxWindow();
  delete w.PinkieModeTransitionFx;
  delete w["__pinkieAsset"];
  vi.restoreAllMocks();
  if (matchMediaDescriptor) {
    Object.defineProperty(window, "matchMedia", matchMediaDescriptor);
  } else {
    Reflect.deleteProperty(window, "matchMedia");
  }
  matchMediaDescriptor = undefined;
  document.body.innerHTML = "";
});

describe("installModeTransitionFx coexistence guard", () => {
  it("yields to the pending executable legacy owner, but not a retired placeholder", () => {
    const script = document.createElement("script");
    script.src = "/laolao-mode-transition-fx.js?v=old";
    script.defer = true;
    // A detached HTML document does not load the test URL.
    const doc = document.implementation.createHTMLDocument("legacy owner");
    doc.head.append(script);
    expect(installModeTransitionFx({ win: window, doc })).toBeNull();
    expect(fxWindow().PinkieModeTransitionFx).toBeUndefined();
    script.type = "application/x-pinkie-legacy";
    installed = installModeTransitionFx({ win: window, doc });
    expect(installed?.publicApi).toBeDefined();
  });

  it.each(["application/json", "application/x-pinkie-legacy", "text/plain"])(
    "ignores non-executable legacy script type %s",
    (type) => {
      const doc = document.implementation.createHTMLDocument("inert legacy");
      const script = doc.createElement("script");
      script.src = "/laolao-mode-transition-fx.js?v=old";
      script.type = type;
      doc.head.append(script);
      installed = installModeTransitionFx({ win: window, doc });
      expect(installed?.publicApi).toBeDefined();
    },
  );

  it("ignores a noModule legacy script on the native module page", () => {
    const doc = document.implementation.createHTMLDocument("old browser");
    const script = doc.createElement("script");
    script.src = "/laolao-mode-transition-fx.js";
    script.noModule = true;
    doc.head.append(script);
    installed = installModeTransitionFx({ win: window, doc });
    expect(installed?.publicApi).toBeDefined();
  });

  it("falls back only after all executable legacy tags fail, not during loader retry", async () => {
    vi.useFakeTimers();
    try {
      const doc = document.implementation.createHTMLDocument("failed legacy");
      const addScript = () => {
        const script = doc.createElement("script");
        script.src = "/laolao-mode-transition-fx.js?v=retry";
        doc.head.append(script);
        return script;
      };
      const first = addScript();
      const second = addScript();
      expect(installModeTransitionFx({ win: window, doc })).toBeNull();
      expect(installModeTransitionFx({ win: window, doc })).toBeNull();
      first.dispatchEvent(new Event("error"));
      await vi.advanceTimersByTimeAsync(0);
      expect(fxWindow().PinkieModeTransitionFx).toBeUndefined();
      second.dispatchEvent(new Event("error"));
      const retry = addScript();
      await vi.advanceTimersByTimeAsync(0);
      expect(fxWindow().PinkieModeTransitionFx).toBeUndefined();
      retry.dispatchEvent(new Event("error"));
      await vi.advanceTimersByTimeAsync(0);
      expect(fxWindow().PinkieModeTransitionFx).toMatchObject({ supported: expect.any(Function) });
      expect(installModeTransitionFx({ win: window, doc })).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it("does not replace a late successful legacy owner after an earlier error", async () => {
    vi.useFakeTimers();
    try {
      const doc = document.implementation.createHTMLDocument("legacy retry succeeds");
      const script = doc.createElement("script");
      script.src = "/laolao-mode-transition-fx.js";
      doc.head.append(script);
      expect(installModeTransitionFx({ win: window, doc })).toBeNull();
      script.dispatchEvent(new Event("error"));
      const owner = Object.freeze({ owner: "legacy" });
      fxWindow().PinkieModeTransitionFx = owner;
      await vi.advanceTimersByTimeAsync(0);
      expect(fxWindow().PinkieModeTransitionFx).toBe(owner);
    } finally {
      vi.useRealTimers();
    }
  });

  it("returns null and preserves a pre-existing window.PinkieModeTransitionFx", () => {
    const existing = Object.freeze({ owner: "laolao-mode-switcher" });
    fxWindow().PinkieModeTransitionFx = existing;

    expect(installModeTransitionFx()).toBeNull();
    expect(installModeTransitionFx({ win: window, doc: document })).toBeNull();
    expect(fxWindow().PinkieModeTransitionFx).toBe(existing);
  });

  it("does not overwrite its own public api when installed twice", () => {
    const first = install();

    expect(installModeTransitionFx({ win: window, doc: document })).toBeNull();
    expect(fxWindow().PinkieModeTransitionFx).toBe(first.publicApi);
  });
});

describe("installModeTransitionFx public api", () => {
  it("publishes the original pure inspection seam without exposing writable mode config", () => {
    const { publicApi } = install();
    const model = publicApi["_test"];
    expect(Object.keys(model.MODES)).toEqual([...EXPECTED_MODES]);
    expect(Object.isFrozen(model)).toBe(true);
    expect(Object.isFrozen(model.MODES)).toBe(true);
    for (const id of EXPECTED_MODES) {
      expect(model.MODES[id]).toEqual(TRANSITION_MODES[id]);
      expect(Object.isFrozen(model.MODES[id])).toBe(true);
      expect(Object.isFrozen(model.MODES[id].anchor)).toBe(true);
      expect(model.makeParticles(id)).toEqual(makeParticles(id));
      expect(
        model.keys(
          [
            [0, 0],
            [10, 5],
          ],
          10,
        ),
      ).toBe(
        keys(
          [
            [0, 0],
            [10, 5],
          ],
          10,
        ),
      );
    }
  });

  it("exposes a frozen api on window and removes it cleanly on dispose()", () => {
    const { publicApi, dispose } = install();

    expect(fxWindow().PinkieModeTransitionFx).toBe(publicApi);
    expect(Object.isFrozen(publicApi)).toBe(true);
    expect(Object.keys(publicApi)).toEqual(
      expect.arrayContaining(["supported", "warm", "play", "assetUrls", "modes"]),
    );
    expect(typeof publicApi.supported).toBe("function");
    expect(typeof publicApi.warm).toBe("function");
    expect(typeof publicApi.play).toBe("function");
    expect(typeof publicApi.assetUrls).toBe("function");
    expect(publicApi.modes).toEqual(expect.arrayContaining([...EXPECTED_MODES]));
    expect(Reflect.set(publicApi, "play", () => null)).toBe(false);

    installed = null;
    dispose();

    expect("PinkieModeTransitionFx" in window).toBe(false);
    expect(fxWindow().PinkieModeTransitionFx).toBeUndefined();

    const second = install();
    expect(second.publicApi).not.toBe(publicApi);
    expect(fxWindow().PinkieModeTransitionFx).toBe(second.publicApi);
  });

  it("returns image/plate/mask urls and honours a __pinkieAsset prefixer attached after install", () => {
    const { publicApi } = install();

    const plain = publicApi.assetUrls("chat");
    expect(plain).not.toBeNull();
    if (!plain) {
      throw new Error("assetUrls('chat') unexpectedly returned null");
    }
    expect(plain).toMatchObject({
      image: expect.any(String),
      plate: expect.any(String),
      mask: expect.any(String),
    });
    for (const url of [plain.image, plain.plate, plain.mask]) {
      expect(url.length).toBeGreaterThan(0);
      expect(url.startsWith(CDN_PREFIX)).toBe(false);
    }
    expect(new Set([plain.image, plain.plate, plain.mask]).size).toBe(3);

    const prefixer = vi.fn((path: string): string => `${CDN_PREFIX}${path.replace(/^\/+/, "")}`);
    fxWindow()["__pinkieAsset"] = prefixer;

    const prefixed = publicApi.assetUrls("chat");
    expect(prefixed).not.toBeNull();
    if (!prefixed) {
      throw new Error("assetUrls('chat') unexpectedly returned null");
    }
    expect(prefixer).toHaveBeenCalled();
    for (const url of [prefixed.image, prefixed.plate, prefixed.mask]) {
      expect(url.startsWith(CDN_PREFIX)).toBe(true);
    }

    delete fxWindow()["__pinkieAsset"];
    expect(publicApi.assetUrls("chat")).toEqual(plain);
  });
});

describe("installModeTransitionFx supported()", () => {
  it("returns false for an unknown mode", () => {
    const { publicApi } = install();

    expect(publicApi.supported("unknown")).toBe(false);
  });

  it("returns false for chat when reduced motion is requested", () => {
    stubReducedMotion(true);
    const { publicApi } = install();

    expect(publicApi.supported("chat")).toBe(false);
  });

  it("returns false for chat when WebGL is unavailable", () => {
    stubReducedMotion(false);
    const { publicApi } = install();

    expect(publicApi.supported("chat")).toBe(false);
  });
});

describe("installModeTransitionFx play()", () => {
  it.each([
    { name: "reduced motion", reduced: true },
    { name: "WebGL unavailable", reduced: false },
  ])("returns null without side effects when $name", ({ reduced }) => {
    stubReducedMotion(reduced);
    document.body.innerHTML = '<div class="laolao-mode-switcher"><button>唠嗑模式</button></div>';
    const before = document.body.innerHTML;
    const { publicApi } = install();

    let result: unknown = undefined;
    expect(() => {
      result = publicApi.play({ id: "chat", label: "唠嗑模式" });
    }).not.toThrow();

    expect(result).toBeNull();
    expect(document.querySelectorAll(FX_SELECTOR)).toHaveLength(0);
    expect(document.body.querySelectorAll("canvas")).toHaveLength(0);
    expect(document.body.innerHTML).toBe(before);
  });
});

// Stub only the browser ports. The stage builder, texture staging/binder,
// particle painter, mounted overlay and public play handle are the real code.
function nativeStageHarness() {
  // The WebGL capability probe caches by Document; use an independent one.
  const doc = document.implementation.createHTMLDocument("Transition");
  const hidden = vi.spyOn(doc, "hidden", "get").mockReturnValue(false);
  const media = new EventTarget();
  let reduced = false;
  Object.defineProperty(media, "matches", { get: () => reduced });
  vi.mocked(window.matchMedia).mockReturnValue(media as MediaQueryList);

  const images: HTMLImageElement[] = [];
  const createElement = doc.createElement.bind(doc);
  vi.spyOn(doc, "createElement").mockImplementation((name, options) => {
    const element = createElement(name, options);
    if (element instanceof HTMLImageElement) {
      Object.defineProperties(element, {
        decode: { value: () => Promise.resolve() },
        naturalWidth: { value: 1672 },
        naturalHeight: { value: 941 },
      });
      images.push(element);
    }
    return element;
  });
  const completeImages = (event = "load", start = 0) => {
    expect(images).toHaveLength(start + 5);
    for (const image of images.slice(start)) {
      image.dispatchEvent(new Event(event));
    }
  };

  const gl = {
    ...Object.fromEntries(
      [
        "activeTexture",
        "attachShader",
        "bindBuffer",
        "bindTexture",
        "bufferData",
        "clear",
        "clearColor",
        "compileShader",
        "deleteBuffer",
        "deleteProgram",
        "deleteShader",
        "deleteTexture",
        "enableVertexAttribArray",
        "linkProgram",
        "pixelStorei",
        "shaderSource",
        "texParameteri",
        "uniform1f",
        "uniform1i",
        "uniform2f",
        "uniform4f",
        "uniform4fv",
        "useProgram",
        "vertexAttribPointer",
        "viewport",
      ].map((name) => [name, () => {}]),
    ),
    createBuffer: () => ({}),
    createProgram: vi.fn(() => ({})),
    createShader: () => ({}),
    createTexture: () => ({}),
    getAttribLocation: () => 0,
    getExtension: () => null,
    getProgramParameter: () => true,
    getUniformLocation: (_program: unknown, name: string) => name,
    drawArrays: vi.fn(),
    texImage2D: vi.fn(),
    uniform3f: vi.fn(),
  };
  const ink = {
    ...Object.fromEntries(
      [
        "arc",
        "beginPath",
        "bezierCurveTo",
        "clearRect",
        "closePath",
        "ellipse",
        "fill",
        "fillRect",
        "lineTo",
        "moveTo",
        "rect",
        "restore",
        "rotate",
        "roundRect",
        "save",
        "scale",
        "setLineDash",
        "setTransform",
        "stroke",
        "translate",
      ].map((name) => [name, () => {}]),
    ),
    createLinearGradient: () => ({ addColorStop() {} }),
    createRadialGradient: () => ({ addColorStop() {} }),
  };
  vi.mocked(HTMLCanvasElement.prototype.getContext).mockImplementation(((name: string) =>
    name === "webgl" ? gl : name === "2d" ? ink : null) as HTMLCanvasElement["getContext"]);

  let now = 0;
  let frameId = 0;
  const pending = new Map<number, FrameRequestCallback>();
  vi.spyOn(window.performance, "now").mockImplementation(() => now);
  vi.spyOn(window, "requestAnimationFrame").mockImplementation((callback) => {
    pending.set(++frameId, callback);
    return frameId;
  });
  vi.spyOn(window, "cancelAnimationFrame").mockImplementation((id) => {
    pending.delete(id);
  });
  const frame = (delta: number) => {
    now += delta;
    const callbacks = [...pending.values()];
    pending.clear();
    for (const callback of callbacks) {
      callback(now);
    }
  };
  const boot = installModeTransitionFx({ win: window, doc });
  if (!boot) {
    throw new Error("transition did not install");
  }
  installed = boot;
  return {
    doc,
    gl,
    boot,
    images,
    frame,
    completeImages,
    hide: () => {
      hidden.mockReturnValue(true);
      doc.dispatchEvent(new Event("visibilitychange"));
    },
    reduce: () => {
      reduced = true;
      media.dispatchEvent(new Event("change"));
    },
  };
}

function nativePlayback(hooks?: Parameters<Installed["publicApi"]["play"]>[1]) {
  const harness = nativeStageHarness();
  const play = harness.boot.publicApi.play(
    {
      id: "chat",
      label: "唠嗑模式",
      phrases: ["准备中"],
      transition: "/laolao-mode-transition-chat.png",
      readyPhrase: "来聊聊吧",
    },
    hooks,
  );
  if (!play) {
    throw new Error("test WebGL stage did not start");
  }
  return { ...harness, play };
}

describe("native shared warm queue", () => {
  it("waits for splash, prioritizes hover, compiles once, and never reuploads cached modes", async () => {
    vi.useFakeTimers();
    try {
      const { doc, boot, gl, images, completeImages } = nativeStageHarness();
      doc.documentElement.dataset.laolaoMode = "chat";
      const splash = doc.createElement("div");
      splash.id = "laolao-splash";
      doc.body.append(splash);
      boot.publicApi.warm("chat");
      boot.publicApi.warm("project");
      boot.publicApi.warm("learning", { soon: true });
      boot.publicApi.warm("project", { soon: true });
      await vi.advanceTimersByTimeAsync(900);
      expect(gl.createProgram).not.toHaveBeenCalled();
      expect(images).toHaveLength(0);
      splash.remove();
      window.dispatchEvent(new Event("laolao:splash-cleared"));
      await vi.advanceTimersByTimeAsync(700);
      expect(gl.createProgram).toHaveBeenCalledTimes(1);
      expect(images[0].getAttribute("src")).toContain("project");
      completeImages("load");
      await vi.advanceTimersByTimeAsync(0);
      expect(images[5].getAttribute("src")).toContain("learning");
      completeImages("load", 5);
      await vi.advanceTimersByTimeAsync(0);
      expect(images[10].getAttribute("src")).toContain("chat");
      completeImages("load", 10);
      await vi.advanceTimersByTimeAsync(0);
      expect(gl.texImage2D).toHaveBeenCalledTimes(15);
      expect(gl.createProgram).toHaveBeenCalledTimes(1);

      // Regression: TransitionWebGLStage stores modes in cache, not modes.
      expect(() => boot.publicApi.warm("project")).not.toThrow();
      await vi.advanceTimersByTimeAsync(200);
      expect(gl.texImage2D).toHaveBeenCalledTimes(15);
      expect(images).toHaveLength(15);
      expect(gl.createProgram).toHaveBeenCalledTimes(1);
    } finally {
      disposeInstalled();
      vi.useRealTimers();
    }
  });
});

describe("legacy switcher playback contract", () => {
  it("keeps both captions animated and samples the compositor track without layout on late frames", async () => {
    const { play, frame, completeImages } = nativePlayback();
    const bar = play.overlay.querySelector<HTMLElement>(".laolao-mode-transition__progress")!;
    const fill = bar.querySelector<HTMLElement>(".laolao-mode-transition__fill-viewport")!;
    vi.spyOn(bar, "clientWidth", "get").mockReturnValue(300);
    vi.spyOn(bar, "clientHeight", "get").mockReturnValue(30);
    const flush = vi.spyOn(bar, "offsetWidth", "get");
    let elapsed = 0;
    const tracks: Keyframe[][] = [];
    for (const node of bar.querySelectorAll("span")) {
      Object.defineProperty(node, "animate", {
        value: (frames: Keyframe[]) => {
          tracks.push(frames);
          return {
            get currentTime() {
              return elapsed;
            },
            cancel: vi.fn(),
          };
        },
      });
    }
    completeImages();
    await play.ready;
    const computed = vi.spyOn(window, "getComputedStyle");
    try {
      elapsed = 1200;
      frame(1200);
      const expected = Number(bar.getAttribute("aria-valuenow"));
      expect(expected).toBeGreaterThan(30);
      expect(expected).toBeLessThanOrEqual(72);
      expect(computed.mock.calls.some(([el]) => el === fill)).toBe(false);
      void play.finish();
      expect(tracks).toHaveLength(10);
      const scale = Number(String(tracks[5]![0]!.transform).slice(7, -1));
      expect(Math.round(((scale - 0.1) / 0.9) * 100)).toBe(expected);
      elapsed = 380;
      for (let i = 0; i < 40; i++) {
        frame(32);
      }
      const messages = [...bar.querySelectorAll(".laolao-mode-transition__msg.is-swapping")];
      expect(messages.map((node) => node.textContent)).toEqual(["来聊聊吧", "来聊聊吧"]);
      expect(bar.getAttribute("aria-valuenow")).toBe("100");
      expect(flush).not.toHaveBeenCalled();
    } finally {
      play.abort();
    }
  });

  it("measures the progress track on mount and resize, not on every painted frame", async () => {
    const { play, frame, completeImages } = nativePlayback();
    const bar = play.overlay.querySelector<HTMLElement>(".laolao-mode-transition__progress")!;
    const width = vi.spyOn(bar, "clientWidth", "get").mockReturnValue(260);
    const height = vi.spyOn(bar, "clientHeight", "get").mockReturnValue(30);
    const messages = [...bar.querySelectorAll<HTMLElement>(".laolao-mode-transition__msg")];
    const flushes = messages.map((node) => vi.spyOn(node, "offsetWidth", "get"));
    completeImages();
    await play.ready;
    try {
      for (let i = 0; i < 80; i++) {
        frame(16);
      }
      expect(width).toHaveBeenCalledTimes(1);
      expect(height).toHaveBeenCalledTimes(1);
      expect(flushes.every((spy) => spy.mock.calls.length === 0)).toBe(true);
      expect(messages.map((node) => node.textContent)).toEqual(["准备中", "准备中"]);
      width.mockReturnValue(310);
      window.dispatchEvent(new Event("resize"));
      frame(16);
      expect(width).toHaveBeenCalledTimes(2);
      expect(height).toHaveBeenCalledTimes(2);
    } finally {
      play.abort();
    }
  });

  it("waits for a mounted, drawn overlay and a later full-coverage frame before navigation", async () => {
    const onExit = vi.fn();
    const { doc, gl, play, frame, completeImages } = nativePlayback({ onExit });
    let ready = false;
    let navigable = false;
    const handoff = async () => {
      await play.ready;
      ready = true;
      await play.covered;
      // This is how the legacy switcher hands the actual overlay to the router.
      play.overlay.dataset.navigation = "router";
      navigable = true;
    };
    const switched = handoff();
    void switched.catch(() => {});
    await Promise.resolve();
    expect(ready).toBe(false);
    expect(play.overlay.isConnected).toBe(false);
    completeImages();
    await play.ready;
    expect(play.overlay).toBe(doc.querySelector(FX_SELECTOR));
    expect(gl.texImage2D).toHaveBeenCalledTimes(5);
    expect(gl.drawArrays).toHaveBeenCalledTimes(2); // stage blank draw + real overlay draw
    expect(navigable).toBe(false);

    const { pop, reveal } = TRANSITION_MODES.chat;
    for (let t = 0; t < pop + reveal; t += 20) {
      frame(Math.min(20, pop + reveal - t));
    }
    await Promise.resolve();
    expect(gl.uniform3f).toHaveBeenLastCalledWith(
      "uReveal",
      expect.any(Number),
      expect.any(Number),
      expect.any(Number),
    );
    expect(navigable).toBe(false);
    frame(20);
    await switched;
    expect(play.overlay.dataset.navigation).toBe("router");
    expect(play.overlay.isConnected).toBe(true);
    play.waiting("设备仍在准备");
    const finishing = play.finish();
    expect(finishing).toBe(play.done);
    for (let i = 0; i < 19; i++) {
      frame(20);
    }
    expect(play.overlay.querySelector(".laolao-mode-transition__msg")?.textContent).toBe(
      "来聊聊吧",
    );
    for (let i = 0; i < 120; i++) {
      frame(20);
    }
    expect(play.overlay.isConnected).toBe(false);
    expect(onExit).toHaveBeenCalledTimes(1);
    await finishing;
  });

  it("prepares the scene before the Metre cue without mounting the cover early", async () => {
    let cue!: () => void;
    const hold = new Promise<void>((resolveHold) => {
      cue = resolveHold;
    });
    const { gl, play, completeImages, frame } = nativePlayback({ hold, intro: 0 });
    completeImages();
    for (let turn = 0; turn < 30; turn++) {
      await Promise.resolve();
    }
    expect(gl.texImage2D).toHaveBeenCalledTimes(5);
    expect(play.overlay.isConnected).toBe(false);
    cue();
    await play.ready;
    expect(play.overlay.isConnected).toBe(true);
    let covered = false;
    const completion = play.covered.then(() => {
      covered = true;
    });
    const { reveal } = TRANSITION_MODES.chat;
    for (let elapsed = 0; elapsed < reveal; elapsed += 20) {
      frame(Math.min(20, reveal - elapsed));
    }
    await Promise.resolve();
    expect(covered).toBe(false);
    frame(20);
    await completion;
    play.abort();
    await play.done;
  });

  it("rejects both barriers on failed assets without mounting or leaking an overlay", async () => {
    const { doc, play, completeImages } = nativePlayback();
    completeImages("error");
    await expect(play.ready).rejects.toThrow("load");
    await expect(play.covered).rejects.toThrow("load");
    await play.done;
    expect(doc.querySelector(FX_SELECTOR)).toBeNull();
  });

  it("settles abort immediately even when textures have not loaded yet", async () => {
    const { doc, play, completeImages } = nativePlayback();
    play.abort();
    await expect(play.ready).rejects.toThrow("aborted");
    await expect(play.covered).rejects.toThrow("aborted");
    await play.done;
    completeImages();
    expect(doc.querySelector(FX_SELECTOR)).toBeNull();
  });

  it.each(["hide", "reduce"] as const)(
    "cleans up when the page should stop painting before coverage: %s",
    async (suspend) => {
      const fixture = nativePlayback();
      const { play, completeImages } = fixture;
      completeImages();
      await play.ready;
      expect(play.overlay.isConnected).toBe(true);
      fixture[suspend]();
      await expect(play.covered).rejects.toThrow(/hidden|reduced/);
      await play.done;
      expect(play.overlay.isConnected).toBe(false);
    },
  );
});

describe("mode-transition-fx stylesheet", () => {
  const fxCss = readFileSync(resolve(here, "../../styles/mode-transition-fx.css"), "utf8");
  const rootCss = readFileSync(
    resolve(here, "../../styles/boot/150-mode-transition-fx.css"),
    "utf8",
  );

  it("is imported by the boot stylesheet", () => {
    expect(rootCss).toMatch(/@import\s+(?:url\(\s*)?["']\.\.\/mode-transition-fx\.css["']/);
  });

  it("contains no !important and no :host-context", () => {
    expect(fxCss.length).toBeGreaterThan(0);
    expect(fxCss).not.toMatch(/!\s*important/i);
    expect(fxCss).not.toContain(":host-context");
  });
});
