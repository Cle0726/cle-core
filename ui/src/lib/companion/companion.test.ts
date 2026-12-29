import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  BUDDY_RIG_GRID_X,
  BUDDY_RIG_GRID_Y,
  BuddyRig,
  analyseBuddyImagePixels,
  attachBuddyRig,
  type BuddyRigHandle,
  type BuddyRigPreparedImage,
} from "./buddy-rig.ts";
import {
  COMPANION_PREF_KEY,
  COMPANION_STATES,
  DEFAULT_COMPANION_PREFS,
  buildClarifyMessage,
  companionArtPath,
  computeBuddyMenuLayout,
  computeHomeLift,
  createCompanionController,
  demoClarifyResult,
  formatZhCompanionError,
  loadCompanionPrefs,
  pickCompanionTerms,
  renderQuoteSvgShape,
  saveCompanionPrefs,
  translateProcessNarration,
  type CompanionStorage,
} from "./companion-controller.ts";
import { createStartupHomeController, type StartupHomeStorage } from "./startup-home-controller.ts";
import {
  COMPANION_MODES,
  STARTUP_HOME_LINES,
  STARTUP_HOME_ONCE_KEY,
  STARTUP_HOME_SKIP_SPLASH_KEY,
  agentForMode,
  decideStartupHomeLaunch,
  deriveRecentSessionTitle,
  formatRelativeWhen,
  greeting,
  isBlankDraftSession,
  isStartupSendButton,
  timeBucket,
} from "./startup-home-data.ts";

const here = path.dirname(fileURLToPath(import.meta.url));
const stylesDir = path.resolve(here, "../../styles");

function createMemoryStorage(
  initial: Record<string, string> = {},
): CompanionStorage & StartupHomeStorage & { data: Map<string, string> } {
  const data = new Map<string, string>(Object.entries(initial));
  return {
    data,
    getItem(key: string): string | null {
      return data.has(key) ? (data.get(key) ?? null) : null;
    },
    setItem(key: string, value: string): void {
      data.set(key, value);
    },
  };
}

function createMockWebGLContext() {
  const loseContext = vi.fn<() => void>();
  const drawElements = vi.fn<(...args: unknown[]) => void>();
  const ctx = {
    VERTEX_SHADER: 0x8b31,
    FRAGMENT_SHADER: 0x8b30,
    COMPILE_STATUS: 0x8b81,
    LINK_STATUS: 0x8b82,
    ARRAY_BUFFER: 0x8892,
    ELEMENT_ARRAY_BUFFER: 0x8893,
    STATIC_DRAW: 0x88e4,
    TEXTURE_2D: 0x0de1,
    TEXTURE0: 0x84c0,
    UNPACK_PREMULTIPLY_ALPHA_WEBGL: 0x9241,
    RGBA: 0x1908,
    UNSIGNED_BYTE: 0x1401,
    UNSIGNED_SHORT: 0x1403,
    FLOAT: 0x1406,
    TEXTURE_MIN_FILTER: 0x2801,
    TEXTURE_MAG_FILTER: 0x2800,
    TEXTURE_WRAP_S: 0x2802,
    TEXTURE_WRAP_T: 0x2803,
    LINEAR: 0x2601,
    CLAMP_TO_EDGE: 0x812f,
    COLOR_BUFFER_BIT: 0x4000,
    BLEND: 0x0be2,
    ONE: 1,
    ONE_MINUS_SRC_ALPHA: 0x0303,
    TRIANGLES: 4,
    createShader: vi.fn<() => object>(() => ({})),
    shaderSource: vi.fn<() => void>(),
    compileShader: vi.fn<() => void>(),
    getShaderParameter: vi.fn<() => boolean>(() => true),
    getShaderInfoLog: vi.fn<() => string>(() => ""),
    createProgram: vi.fn<() => object>(() => ({})),
    attachShader: vi.fn<() => void>(),
    linkProgram: vi.fn<() => void>(),
    getProgramParameter: vi.fn<() => boolean>(() => true),
    getProgramInfoLog: vi.fn<() => string>(() => ""),
    getUniformLocation: vi.fn<(_p: unknown, name: string) => object>((_p, name) => ({ name })),
    getAttribLocation: vi.fn<() => number>(() => 0),
    createBuffer: vi.fn<() => object>(() => ({})),
    bindBuffer: vi.fn<() => void>(),
    bufferData: vi.fn<() => void>(),
    createTexture: vi.fn<() => object>(() => ({})),
    bindTexture: vi.fn<() => void>(),
    pixelStorei: vi.fn<() => void>(),
    texImage2D: vi.fn<() => void>(),
    texParameteri: vi.fn<() => void>(),
    viewport: vi.fn<() => void>(),
    clearColor: vi.fn<() => void>(),
    clear: vi.fn<() => void>(),
    useProgram: vi.fn<() => void>(),
    enable: vi.fn<() => void>(),
    blendFunc: vi.fn<() => void>(),
    enableVertexAttribArray: vi.fn<() => void>(),
    vertexAttribPointer: vi.fn<() => void>(),
    uniform1f: vi.fn<() => void>(),
    uniform1i: vi.fn<() => void>(),
    uniform2f: vi.fn<() => void>(),
    uniform3fv: vi.fn<() => void>(),
    uniform4f: vi.fn<() => void>(),
    uniform4fv: vi.fn<() => void>(),
    activeTexture: vi.fn<() => void>(),
    drawElements,
    getExtension: vi.fn<(name: string) => { loseContext: () => void } | null>((name) =>
      name === "WEBGL_lose_context" ? { loseContext } : null,
    ),
  };
  return {
    gl: ctx as unknown as WebGLRenderingContext,
    loseContext,
    drawElements,
  };
}

function createFakePreparedImage(): BuddyRigPreparedImage {
  const width = 400;
  const height = 235;
  const maskData = new Uint8ClampedArray(width * height * 4);
  return {
    img: {} as unknown as TexImageSource,
    width,
    height,
    eyes: [
      { box: [0.22, 0.35, 0.3, 0.5], cx: 0.26, cy: 0.42, lid: [0.98, 0.76, 0.87] },
      { box: [0.34, 0.35, 0.42, 0.5], cx: 0.38, cy: 0.42, lid: [0.98, 0.76, 0.87] },
    ],
    head: { x: 0.32, y: 0.42 },
    weights: new Float32Array((BUDDY_RIG_GRID_X + 1) * (BUDDY_RIG_GRID_Y + 1) * 3),
    mask: { data: maskData, width, height, colorSpace: "srgb" } as ImageData,
  };
}

function createFakeRaf() {
  let nextId = 1;
  const queue = new Map<number, FrameRequestCallback>();
  return {
    requestAnimationFrame: (cb: FrameRequestCallback): number => {
      const id = nextId;
      nextId += 1;
      queue.set(id, cb);
      return id;
    },
    cancelAnimationFrame: (id: number): void => {
      queue.delete(id);
    },
    step(timestamp: number): number {
      const entries = [...queue.entries()];
      queue.clear();
      for (const [, cb] of entries) {
        cb(timestamp);
      }
      return entries.length;
    },
    pendingCount(): number {
      return queue.size;
    },
  };
}

function createMock2DContext(): CanvasRenderingContext2D {
  const gradient = { addColorStop: vi.fn<() => void>() };
  return {
    setTransform: vi.fn<() => void>(),
    clearRect: vi.fn<() => void>(),
    save: vi.fn<() => void>(),
    restore: vi.fn<() => void>(),
    translate: vi.fn<() => void>(),
    rotate: vi.fn<() => void>(),
    beginPath: vi.fn<() => void>(),
    closePath: vi.fn<() => void>(),
    ellipse: vi.fn<() => void>(),
    moveTo: vi.fn<() => void>(),
    lineTo: vi.fn<() => void>(),
    quadraticCurveTo: vi.fn<() => void>(),
    bezierCurveTo: vi.fn<() => void>(),
    fill: vi.fn<() => void>(),
    stroke: vi.fn<() => void>(),
    fillRect: vi.fn<() => void>(),
    drawImage: vi.fn<() => void>(),
    createRadialGradient: vi.fn<() => typeof gradient>(() => gradient),
    createLinearGradient: vi.fn<() => typeof gradient>(() => gradient),
    globalAlpha: 1,
    fillStyle: "",
    strokeStyle: "",
    lineWidth: 1,
    lineCap: "butt",
  } as unknown as CanvasRenderingContext2D;
}

function createSyntheticEyesBuffer(
  width: number,
  height: number,
  twoEyes: boolean,
): Uint8ClampedArray {
  const px = new Uint8ClampedArray(width * height * 4);
  // Fill body with light pink skin
  for (let y = 10; y < height - 5; y += 1) {
    for (let x = 10; x < width - 10; x += 1) {
      const i = (y * width + x) * 4;
      px[i] = 248;
      px[i + 1] = 194;
      px[i + 2] = 222;
      px[i + 3] = 255;
    }
  }
  const paintEye = (cx: number, cy: number) => {
    for (let dy = -6; dy <= 6; dy += 1) {
      for (let dx = -6; dx <= 6; dx += 1) {
        const dist = Math.hypot(dx, dy);
        if (dist > 6) {
          continue;
        }
        const i = ((cy + dy) * width + (cx + dx)) * 4;
        if (dist <= 2) {
          // Dark pupil
          px[i] = 20;
          px[i + 1] = 20;
          px[i + 2] = 20;
          px[i + 3] = 255;
        } else {
          // Blue iris
          px[i] = 40;
          px[i + 1] = 150;
          px[i + 2] = 230;
          px[i + 3] = 255;
        }
      }
    }
  };
  paintEye(Math.round(width * 0.28), Math.round(height * 0.45));
  if (twoEyes) {
    paintEye(Math.round(width * 0.4), Math.round(height * 0.45));
  }
  return px;
}

function checkBalancedBraces(css: string): { balanced: boolean; opens: number; closes: number } {
  let depth = 0;
  let opens = 0;
  let closes = 0;
  for (const ch of css) {
    if (ch === "{") {
      depth += 1;
      opens += 1;
    } else if (ch === "}") {
      depth -= 1;
      closes += 1;
      if (depth < 0) {
        return { balanced: false, opens, closes };
      }
    }
  }
  return { balanced: depth === 0 && opens > 0, opens, closes };
}

function resetDom(): void {
  document.body.innerHTML = "";
  const root = document.documentElement;
  for (const attr of Array.from(root.attributes)) {
    root.removeAttribute(attr.name);
  }
  root.removeAttribute("style");
  Object.defineProperty(document, "hidden", { value: false, configurable: true });
  Object.defineProperty(document, "visibilityState", { value: "visible", configurable: true });
}

describe("K6-20 startup-home-data & startup-home-controller", () => {
  const cleanups: Array<() => void> = [];

  afterEach(() => {
    while (cleanups.length > 0) {
      cleanups.pop()?.();
    }
    vi.restoreAllMocks();
    vi.useRealTimers();
    resetDom();
  });

  it("maps hours into all five time buckets accurately", () => {
    expect(timeBucket(new Date(2026, 4, 1, 5, 0))).toBe("morning");
    expect(timeBucket(new Date(2026, 4, 1, 10, 59))).toBe("morning");
    expect(timeBucket(new Date(2026, 4, 1, 11, 0))).toBe("noon");
    expect(timeBucket(new Date(2026, 4, 1, 12, 59))).toBe("noon");
    expect(timeBucket(new Date(2026, 4, 1, 13, 0))).toBe("afternoon");
    expect(timeBucket(new Date(2026, 4, 1, 17, 59))).toBe("afternoon");
    expect(timeBucket(new Date(2026, 4, 1, 18, 0))).toBe("evening");
    expect(timeBucket(new Date(2026, 4, 1, 22, 59))).toBe("evening");
    expect(timeBucket(new Date(2026, 4, 1, 23, 0))).toBe("night");
    expect(timeBucket(new Date(2026, 4, 1, 0, 0))).toBe("night");
    expect(timeBucket(new Date(2026, 4, 1, 4, 59))).toBe("night");
  });

  it("selects and caches ordinary mode/time greetings without canned festival copy", () => {
    const morning = new Date(2026, 4, 1, 9, 0);
    const cache = new Map<string, string>();
    for (const selected of COMPANION_MODES) {
      const first = greeting(selected, morning, () => 0, cache);
      expect(first).toBe(STARTUP_HOME_LINES[selected].morning[0]);
      expect(greeting(selected, morning, () => 0.99, cache)).toBe(first);
      expect(greeting(selected, morning, () => 1, new Map())).toBe(
        STARTUP_HOME_LINES[selected].morning.at(-1),
      );
    }
    expect(greeting("unknown-mode", morning, () => 0, new Map())).toBe(
      STARTUP_HOME_LINES.chat.morning[0],
    );
  });

  it("decides cold-launch vs mode-switch vs docked vs reload vs repeat launches", () => {
    expect(
      decideStartupHomeLaunch({
        pathname: "/chat",
        docked: false,
        seen: false,
        switching: false,
        navType: "navigate",
      }),
    ).toStrictEqual({ active: true, kind: "cold-launch" });

    expect(
      decideStartupHomeLaunch({
        pathname: "/chat/",
        docked: false,
        seen: true,
        switching: true,
        navType: "reload",
      }),
    ).toStrictEqual({ active: true, kind: "mode-switch" });

    expect(
      decideStartupHomeLaunch({
        pathname: "/chat",
        docked: true,
        seen: false,
        switching: true,
        navType: "navigate",
      }),
    ).toStrictEqual({ active: false, kind: "skipped-docked" });

    expect(
      decideStartupHomeLaunch({
        pathname: "/settings/models",
        docked: false,
        seen: false,
        switching: false,
        navType: "navigate",
      }),
    ).toStrictEqual({ active: false, kind: "skipped-path" });

    expect(
      decideStartupHomeLaunch({
        pathname: "/chat",
        docked: false,
        seen: true,
        switching: false,
        navType: "navigate",
      }),
    ).toStrictEqual({ active: false, kind: "skipped-repeat" });

    expect(
      decideStartupHomeLaunch({
        pathname: "/chat",
        docked: false,
        seen: false,
        switching: false,
        navType: "reload",
      }),
    ).toStrictEqual({ active: false, kind: "skipped-reload" });
  });

  it("formats recent session titles, blank sessions, send buttons, and agent mappings", () => {
    expect(agentForMode("chat")).toBe("main");
    expect(agentForMode("metre")).toBe("metre");
    expect(deriveRecentSessionTitle({ key: "agent:main:main", label: "新会话 2" })).toBe("主会话");
    expect(deriveRecentSessionTitle({ key: "agent:main:1", derivedTitle: "周报整理" })).toBe(
      "周报整理",
    );
    expect(deriveRecentSessionTitle({ key: "agent:main:1", label: "agent:main:1" })).toBe("");

    expect(
      isBlankDraftSession({ key: "agent:main:dashboard:abc", label: "新会话 1" }, "main"),
    ).toBe(true);
    expect(
      isBlankDraftSession(
        { key: "agent:main:dashboard:abc", label: "新会话 1", lastMessagePreview: "hi" },
        "main",
      ),
    ).toBe(false);

    const now = new Date(2026, 4, 10, 15, 0);
    expect(formatRelativeWhen(new Date(2026, 4, 10, 9, 0).getTime(), now)).toBe("今天");
    expect(formatRelativeWhen(new Date(2026, 4, 9, 20, 0).getTime(), now)).toBe("昨天");
    expect(formatRelativeWhen(new Date(2026, 4, 1, 10, 0).getTime(), now)).toBe("5月1日");

    const sendBtn = document.createElement("button");
    sendBtn.className = "chat-send-btn";
    expect(isStartupSendButton(sendBtn)).toBe(true);
    sendBtn.classList.add("chat-send-btn--voice");
    expect(isStartupSendButton(sendBtn)).toBe(false);
  });

  it("mounts on cold launch, renders recent sessions, reveals after splash, and cleans up on dismiss & destroy", async () => {
    const main = document.createElement("div");
    main.className = "chat-main";
    document.body.append(main);
    const splash = document.createElement("div");
    splash.id = "laolao-splash";
    document.body.append(splash);

    const sessionStore = createMemoryStorage();
    const localStore = createMemoryStorage();
    const navigateSession = vi.fn<(key: string) => void>();
    const gwRequest = vi.fn<
      (method: string, params?: Record<string, unknown>, timeoutMs?: number) => Promise<unknown>
    >(async (method) => {
      if (method === "pinkie.home.lines") {
        return { lines: [] };
      }
      if (method === "sessions.list") {
        return {
          sessions: [
            {
              key: "agent:main:work-1",
              derivedTitle: "重构首页",
              updatedAt: new Date(2026, 4, 10, 8, 0).getTime(),
            },
            {
              key: "agent:main:subagent:ignored",
              derivedTitle: "子代理",
              updatedAt: new Date(2026, 4, 10, 9, 0).getTime(),
            },
          ],
        };
      }
      return {};
    });

    const controller = createStartupHomeController({
      sessionStorage: sessionStore,
      localStorage: localStore,
      getHref: () => "http://localhost/chat?session=agent:main:main",
      getNavigationType: () => "navigate",
      clock: () => new Date(2026, 4, 10, 9, 0),
      random: () => 0,
      gwRequest,
      navigateSession,
    });
    cleanups.push(() => controller.destroy());

    // Zero side effects before start()
    expect(controller.getStatus().started).toBe(false);
    expect(document.documentElement.hasAttribute("data-laolao-startup-home")).toBe(false);

    const decision = controller.start();
    expect(decision).toStrictEqual({ active: true, kind: "cold-launch" });
    expect(sessionStore.getItem(STARTUP_HOME_ONCE_KEY)).toBe("1");
    expect(document.documentElement.getAttribute("data-laolao-startup-home")).toBe("1");
    expect(document.documentElement.hasAttribute("data-laolao-startup-ready")).toBe(false);

    // Reveal during splash leave, then clear splash
    controller.prepareReveal();
    expect(document.documentElement.getAttribute("data-laolao-startup-reveal")).toBe("1");

    window.dispatchEvent(new CustomEvent("laolao:splash-cleared", { detail: { docked: false } }));
    expect(document.documentElement.getAttribute("data-laolao-startup-ready")).toBe("1");
    expect(document.documentElement.hasAttribute("data-laolao-startup-reveal")).toBe(false);

    // Wait for async recent session microtasks + rAF mount
    await Promise.resolve();
    await Promise.resolve();
    controller.mount();

    expect(main.querySelector(".laolao-startup-home__greeting")?.textContent).toBe(
      STARTUP_HOME_LINES.chat.morning[0],
    );
    expect(localStore.getItem("laolao:startup-home-festival")).toBeNull();
    expect(gwRequest.mock.calls.map(([method]) => method)).not.toContain("pinkie.metre.today");

    const recentButtons = main.querySelectorAll<HTMLButtonElement>(".laolao-startup-home__item");
    expect(recentButtons).toHaveLength(1);
    expect(recentButtons[0]?.querySelector(".laolao-startup-home__item-title")?.textContent).toBe(
      "重构首页",
    );

    // Clicking a recent session dismisses home and navigates
    recentButtons[0]?.click();
    expect(controller.active).toBe(false);
    expect(navigateSession).toHaveBeenCalledExactlyOnceWith("agent:main:work-1");
    expect(document.documentElement.hasAttribute("data-laolao-startup-home")).toBe(false);
    expect(main.querySelector(".laolao-startup-home")).toBeNull();
    expect(main.querySelector(".laolao-startup-home__recent")).toBeNull();

    // Mode handoff re-enters home
    window.dispatchEvent(
      new CustomEvent("laolao:mode-session-handoff", {
        detail: { mode: "project", sessionKey: "agent:project:main" },
      }),
    );
    expect(controller.active).toBe(true);

    // Destroy removes all listeners so subsequent mode handoffs do not reactivate
    controller.destroy();
    expect(controller.active).toBe(false);
    window.dispatchEvent(
      new CustomEvent("laolao:mode-session-handoff", {
        detail: { mode: "thinking", sessionKey: "agent:thinking:main" },
      }),
    );
    expect(controller.active).toBe(false);
  });

  it("activates on mode-switch even after startup-home-seen is set and skips when docked", () => {
    const main = document.createElement("div");
    main.className = "chat-main";
    document.body.append(main);

    const switchStore = createMemoryStorage({
      [STARTUP_HOME_ONCE_KEY]: "1",
      [STARTUP_HOME_SKIP_SPLASH_KEY]: "1",
    });
    const modeSwitchCtrl = createStartupHomeController({
      sessionStorage: switchStore,
      getHref: () => "http://localhost/chat",
    });
    cleanups.push(() => modeSwitchCtrl.destroy());
    expect(modeSwitchCtrl.start()).toStrictEqual({ active: true, kind: "mode-switch" });
    modeSwitchCtrl.destroy();

    const dockedCtrl = createStartupHomeController({
      sessionStorage: createMemoryStorage(),
      getHref: () => "http://localhost/chat?laolao-dock=1",
    });
    cleanups.push(() => dockedCtrl.destroy());
    expect(dockedCtrl.start()).toStrictEqual({ active: false, kind: "skipped-docked" });
  });

  it("ignores IME composing Enter (WebKit keyCode 229) on startup home", () => {
    const main = document.createElement("div");
    main.className = "chat-main";
    const combo = document.createElement("div");
    combo.className = "agent-chat__composer-combobox";
    const ta = document.createElement("textarea");
    ta.value = "你好";
    combo.append(ta);
    main.append(combo);
    document.body.append(main);

    const createSession = vi.fn<() => Promise<string>>(async () => "agent:main:new");
    const ctrl = createStartupHomeController({
      sessionStorage: createMemoryStorage(),
      getHref: () => "http://localhost/chat",
      createSession,
    });
    cleanups.push(() => ctrl.destroy());
    ctrl.start();

    const imeEvent = new KeyboardEvent("keydown", {
      key: "Enter",
      bubbles: true,
      cancelable: true,
    });
    Object.defineProperty(imeEvent, "keyCode", { value: 229 });
    ta.dispatchEvent(imeEvent);

    expect(imeEvent.defaultPrevented).toBe(false);
    expect(createSession).not.toHaveBeenCalled();
  });
});

describe("K6-20 buddy-rig", () => {
  const cleanups: Array<() => void> = [];

  afterEach(() => {
    while (cleanups.length > 0) {
      cleanups.pop()?.();
    }
    vi.restoreAllMocks();
    resetDom();
  });

  it("analyses two eyes with dark pupils and ignores single-blob false positives", () => {
    const twoEyes = analyseBuddyImagePixels(createSyntheticEyesBuffer(120, 80, true), 120, 80);
    expect(twoEyes.eyes).toHaveLength(2);
    expect(twoEyes.weights).toHaveLength((BUDDY_RIG_GRID_X + 1) * (BUDDY_RIG_GRID_Y + 1) * 3);

    const singleBlob = analyseBuddyImagePixels(createSyntheticEyesBuffer(120, 80, false), 120, 80);
    expect(singleBlob.eyes).toHaveLength(0);
    expect(singleBlob.head).toStrictEqual({ x: 0.33, y: 0.5 });
  });

  it("returns null from attachBuddyRig when reduced-motion is enabled or WebGL is unavailable", () => {
    const figure = document.createElement("button");
    document.body.append(figure);
    const mockGl = createMockWebGLContext();

    expect(
      attachBuddyRig(figure, {
        isReducedMotion: () => true,
        getWebGLContext: () => mockGl.gl,
      }),
    ).toBeNull();

    expect(
      attachBuddyRig(figure, {
        isReducedMotion: () => false,
        getWebGLContext: () => null,
      }),
    ).toBeNull();
  });

  it("runs pose transitions, rest-mode & hidden-tab pause/resume, image load safety, and destroy cleanup", async () => {
    const figure = document.createElement("button");
    document.body.append(figure);
    const { gl, loseContext, drawElements } = createMockWebGLContext();
    const raf = createFakeRaf();
    let now = 1000;
    let resting = false;
    const onReady = vi.fn<() => void>();
    const prepared = createFakePreparedImage();
    const prepareImage = vi.fn<(src: string) => Promise<BuddyRigPreparedImage>>(async (src) => {
      if (src.includes("broken")) {
        throw new Error("404");
      }
      return prepared;
    });

    const rig = new BuddyRig(figure, {
      getWebGLContext: () => gl,
      getPixelRatio: (cap) => Math.min(cap, 1.5),
      isResting: () => resting,
      now: () => now,
      random: () => 0.5,
      requestAnimationFrame: raf.requestAnimationFrame,
      cancelAnimationFrame: raf.cancelAnimationFrame,
      prepareImage,
      onReady,
    });
    cleanups.push(() => rig.destroy());

    // Failed image load returns false safely without unhandled rejection (L93 fix)
    await expect(rig.setImage("/broken.png")).resolves.toBe(false);

    // Load valid image & step first frame
    await expect(rig.setImage("/rest.png")).resolves.toBe(true);
    expect(rig.isRunning()).toBe(true);
    now += 16;
    raf.step(now);
    expect(onReady).toHaveBeenCalledOnce();
    expect(drawElements).toHaveBeenCalledOnce();

    // Pose & mood transitions
    rig.look(200, 100);
    rig.impulse("hop");
    expect(rig.getPoseState().vLift).toBe(220);
    now += 32;
    raf.step(now);
    expect(rig.getPoseState().lift).toBeGreaterThan(0);

    rig.impulse("scroll", 1000);
    expect(rig.getPoseState().hair).toBeGreaterThan(0);

    rig.setMood("sleepy");
    expect(rig.getMood()).toBe("sleepy");
    expect(rig.getTarget()).toStrictEqual({ theta: 0, hx: 0, hy: 0 });

    // Rest-mode pause and resume
    resting = true;
    window.dispatchEvent(new Event("pinkie:rest-change"));
    expect(rig.isRunning()).toBe(false);
    expect(raf.pendingCount()).toBe(0);

    resting = false;
    window.dispatchEvent(new Event("pinkie:rest-change"));
    expect(rig.isRunning()).toBe(true);
    expect(raf.pendingCount()).toBe(1);

    // Hidden-tab pause and resume
    Object.defineProperty(document, "hidden", { value: true, configurable: true });
    document.dispatchEvent(new Event("visibilitychange"));
    expect(rig.isRunning()).toBe(false);

    Object.defineProperty(document, "hidden", { value: false, configurable: true });
    document.dispatchEvent(new Event("visibilitychange"));
    expect(rig.isRunning()).toBe(true);

    // Explicit pause/resume (mode transitions)
    rig.pause(true);
    expect(rig.isPaused()).toBe(true);
    expect(rig.isRunning()).toBe(false);
    rig.pause(false);
    expect(rig.isPaused()).toBe(false);
    expect(rig.isRunning()).toBe(true);

    // Destroy releases canvas, rAF, WebGL context, and listeners
    rig.destroy();
    expect(rig.isDead()).toBe(true);
    expect(rig.isRunning()).toBe(false);
    expect(raf.pendingCount()).toBe(0);
    expect(loseContext).toHaveBeenCalledOnce();
    expect(figure.querySelector(".pinkie-buddy__rig")).toBeNull();

    // Subsequent events must NOT restart rAF after destroy
    document.dispatchEvent(new Event("visibilitychange"));
    window.dispatchEvent(new Event("pinkie:rest-change"));
    expect(raf.pendingCount()).toBe(0);
  });
});

describe("K6-20 companion-controller", () => {
  const cleanups: Array<() => void> = [];

  afterEach(() => {
    while (cleanups.length > 0) {
      cleanups.pop()?.();
    }
    vi.restoreAllMocks();
    vi.useRealTimers();
    resetDom();
  });

  it("loads, saves, and falls back safely on corrupt JSON or throwing storage", () => {
    expect(loadCompanionPrefs(null)).toStrictEqual(DEFAULT_COMPANION_PREFS);
    expect(loadCompanionPrefs(createMemoryStorage())).toStrictEqual(DEFAULT_COMPANION_PREFS);
    expect(
      loadCompanionPrefs(createMemoryStorage({ [COMPANION_PREF_KEY]: "{not-valid-json" })),
    ).toStrictEqual(DEFAULT_COMPANION_PREFS);
    expect(loadCompanionPrefs(createMemoryStorage({ [COMPANION_PREF_KEY]: "123" }))).toStrictEqual(
      DEFAULT_COMPANION_PREFS,
    );

    const store = createMemoryStorage();
    expect(saveCompanionPrefs(store, { ambient: false, narrate: true, quotes: false })).toBe(true);
    expect(loadCompanionPrefs(store)).toStrictEqual({
      ambient: false,
      narrate: true,
      quotes: false,
    });

    const brokenStore: CompanionStorage = {
      getItem: () => {
        throw new Error("SecurityError");
      },
      setItem: () => {
        throw new Error("QuotaExceededError");
      },
    };
    expect(loadCompanionPrefs(brokenStore)).toStrictEqual(DEFAULT_COMPANION_PREFS);
    expect(saveCompanionPrefs(brokenStore, DEFAULT_COMPANION_PREFS)).toBe(false);
  });

  it("enforces pure guards: absolute art paths, P4 zhError, menu clamping, home lift, narration, terms, and quotes", () => {
    for (const mode of COMPANION_MODES) {
      for (const state of COMPANION_STATES) {
        expect(companionArtPath(mode, state)).toBe(`/laolao-pinkie-buddy-${mode}-${state}.png`);
      }
      const svg = renderQuoteSvgShape(mode, 120, 48, `test-${mode}`, 80);
      expect(svg).toContain('class="pq__shape"');
      expect(svg).toContain('class="pq__body"');
    }

    const warn = vi.fn<(msg: string, err?: unknown) => void>();
    expect(formatZhCompanionError(new Error("模型暂时不可用"), "兜底", warn)).toBe(
      "模型暂时不可用",
    );
    expect(formatZhCompanionError(new Error("ECONNREFUSED socket hang up"), "连接失败", warn)).toBe(
      "连接失败",
    );
    expect(formatZhCompanionError(new Error('{"error":"bad"}'), "格式错误", warn)).toBe("格式错误");
    expect(warn).toHaveBeenCalledTimes(3);

    // DPI-independent menu clamping
    const aboveLayout = computeBuddyMenuLayout(
      { top: 500, bottom: 580, right: 900 },
      { width: 228, height: 240 },
      { left: 0, top: 0, width: 920, height: 640 },
      48,
    );
    expect(aboveLayout.placement).toBe("above");
    expect(aboveLayout.top).toBeGreaterThanOrEqual(56);
    expect(aboveLayout.left + aboveLayout.width).toBeLessThanOrEqual(908);

    const belowLayout = computeBuddyMenuLayout(
      { top: 70, bottom: 130, right: 200 },
      { width: 228, height: 240 },
      { left: 0, top: 0, width: 320, height: 600 },
      48,
    );
    expect(belowLayout.placement).toBe("below");
    expect(belowLayout.left).toBe(12);

    // Home lift guard when bubble hidden/missing (fix ce1d1aaf)
    expect(
      computeHomeLift({
        startupHomeActive: true,
        bubbleShown: false,
        currentLift: 0,
        bubbleRect: null,
        welcomeRect: null,
        homeRect: null,
      }),
    ).toBe(0);
    expect(
      computeHomeLift({
        startupHomeActive: true,
        bubbleShown: true,
        currentLift: 0,
        bubbleRect: { width: 200, left: 100, right: 300, top: 220 },
        welcomeRect: { left: 120, right: 320, top: 180, bottom: 250 },
        homeRect: { top: 100 },
      }),
    ).toBe(38);

    expect(translateProcessNarration("exec: git status")).toBe("碧琪在看改动记录");
    expect(translateProcessNarration("web_search: vitest")).toBe("碧琪在网上查资料");
    expect(translateProcessNarration("custom unknown tool")).toBe("碧琪在忙一个小步骤");

    const group = document.createElement("div");
    group.innerHTML =
      '<div class="chat-text">使用 <code>WebGL</code> 和 <code>apply_patch</code> 调试 TypeScript。</div>';
    expect(pickCompanionTerms(group)).toContain("WebGL");
    expect(pickCompanionTerms(group)).toContain("apply_patch");

    const clarify = demoClarifyResult("做一个记账工具");
    expect(buildClarifyMessage("做一个记账工具", clarify, [1, 0])).toBe(
      "做一个记账工具\n我的选择：全家一起记；电脑。其余你按推荐来。",
    );
    const readyClarify = demoClarifyResult("把按钮改成蓝色");
    expect(buildClarifyMessage("把按钮改成蓝色", readyClarify, [])).toBe("把按钮改成蓝色");
  });

  it("does not mount a companion in Metre and removes it on mode changes", () => {
    vi.useFakeTimers();
    const shell = document.createElement("div");
    shell.className = "agent-chat__composer-shell";
    document.body.append(shell);
    document.documentElement.setAttribute("data-laolao-mode", "metre");
    const controller = createCompanionController({ rigWarmer: vi.fn() });
    cleanups.push(() => controller.destroy());

    controller.start();
    controller.mount();
    vi.advanceTimersByTime(800);
    expect(shell.querySelector(".pinkie-buddy")).toBeNull();

    document.documentElement.setAttribute("data-laolao-mode", "chat");
    window.dispatchEvent(new Event("laolao:modechange"));
    controller.beat();
    expect(shell.querySelector(".pinkie-buddy")).not.toBeNull();
    shell.querySelector<HTMLButtonElement>(".pinkie-buddy__figure")?.click();
    expect(document.body.querySelector(":scope > .pinkie-buddy__menu")).not.toBeNull();
    controller.suspend();

    document.documentElement.setAttribute("data-laolao-mode", "metre");
    window.dispatchEvent(new Event("laolao:modechange"));
    expect(document.querySelector(".pinkie-buddy")).toBeNull();
    vi.advanceTimersByTime(800);
    expect(document.querySelector(".pinkie-buddy")).toBeNull();

    document.documentElement.setAttribute("data-laolao-mode", "chat");
    controller.resume();
    expect(shell.querySelector(".pinkie-buddy .pinkie-buddy__menu")).not.toBeNull();
  });

  it("handles preference toggles, mood/speech transitions, focus timer, narration, rest/visibility guards, suspend/resume, and destroy cleanup", () => {
    vi.useFakeTimers();
    const card = document.createElement("div");
    card.className = "card chat";
    const shell = document.createElement("div");
    shell.className = "agent-chat__composer-shell";
    const inputWrap = document.createElement("div");
    inputWrap.className = "agent-chat__input";
    const combo = document.createElement("div");
    combo.className = "agent-chat__composer-combobox";
    const ta = document.createElement("textarea");
    const sendBtn = document.createElement("button");
    sendBtn.className = "chat-send-btn";
    combo.append(ta);
    inputWrap.append(combo, sendBtn);
    shell.append(inputWrap);
    card.append(shell);
    document.body.append(card);

    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation((type) =>
      type === "2d" ? createMock2DContext() : null,
    );
    vi.spyOn(card, "getBoundingClientRect").mockReturnValue({
      width: 800,
      height: 600,
      top: 0,
      left: 0,
      right: 800,
      bottom: 600,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    });

    const storage = createMemoryStorage();
    let now = 1_000_000;
    let perfNow = 0;
    let away = false;
    const floatMark = vi.fn<(x: number, y: number, kind: string) => void>();
    let reduced = false;

    const mockRigDestroy = vi.fn<() => void>();
    const mockRigImpulse = vi.fn<(kind: string, amount?: number) => void>();
    const mockRigSetMood = vi.fn<(mood: string) => void>();
    const mockRigPause = vi.fn<(on: boolean) => void>();
    const rigFactory = vi.fn<(figure: HTMLButtonElement) => BuddyRigHandle>(() => ({
      canvas: document.createElement("canvas"),
      setImage: vi.fn<() => Promise<boolean>>(async () => true),
      setMood: mockRigSetMood,
      impulse: mockRigImpulse,
      attend: vi.fn<() => void>(),
      look: vi.fn<() => void>(),
      aim: vi.fn<() => void>(),
      resize: vi.fn<() => void>(),
      kick: vi.fn<() => void>(),
      pause: mockRigPause,
      getMood: () => "rest",
      getPoseState: () => ({
        theta: 0,
        vTheta: 0,
        hx: 0,
        vhx: 0,
        hy: 0,
        vhy: 0,
        sq: 0,
        vsq: 0,
        lift: 0,
        vLift: 0,
        hair: 0,
        tailPh: 0,
        tailKick: 0,
        blink: 0,
      }),
      getTarget: () => ({ theta: 0, hx: 0, hy: 0 }),
      isPaused: () => false,
      isDead: () => false,
      isRunning: () => true,
      destroy: mockRigDestroy,
    }));

    const controller = createCompanionController({
      storage,
      preview: true,
      now: () => now,
      perfNow: () => perfNow,
      isReducedMotion: () => reduced,
      rest: { isAway: () => away, isResting: () => away },
      immersion: { floatMark },
      rigFactory,
      rigWarmer: vi.fn<() => void>(),
      sleepyAfterMs: 5000,
      focusMinutes: 1,
    });
    cleanups.push(() => controller.destroy());

    // Zero side effects before start()
    expect(shell.querySelector(".pinkie-buddy")).toBeNull();

    controller.start();
    expect(shell.querySelector(".pinkie-buddy")).not.toBeNull();
    expect(shell.querySelector(".pinkie-focus-track")).not.toBeNull();
    expect(controller.getState()).toBe("rest");
    expect(controller.ambient.isRunning()).toBe(true);

    // Rest-away guard pauses ambient canvas
    away = true;
    window.dispatchEvent(new Event("pinkie:rest-change"));
    expect(controller.ambient.isRunning()).toBe(false);
    away = false;
    window.dispatchEvent(new Event("pinkie:rest-change"));
    expect(controller.ambient.isRunning()).toBe(true);

    // Hidden-tab guard pauses ambient canvas
    Object.defineProperty(document, "hidden", { value: true, configurable: true });
    document.dispatchEvent(new Event("visibilitychange"));
    expect(controller.ambient.isRunning()).toBe(false);
    Object.defineProperty(document, "hidden", { value: false, configurable: true });
    document.dispatchEvent(new Event("visibilitychange"));
    expect(controller.ambient.isRunning()).toBe(true);

    // Interval ticks, visibility and rest events cannot wake ambient behind a transition.
    window.dispatchEvent(new Event("laolao:mode-transition-start"));
    controller.beat();
    document.dispatchEvent(new Event("visibilitychange"));
    expect(controller.ambient.isRunning()).toBe(false);
    window.dispatchEvent(new Event("laolao:mode-transition-finished"));
    vi.advanceTimersByTime(299);
    expect(controller.ambient.isRunning()).toBe(false);
    vi.advanceTimersByTime(1);
    expect(controller.ambient.isRunning()).toBe(true);

    // Ambient, narrate, and quotes preference toggles persist
    controller.setPref("ambient", false);
    expect(controller.ambient.isRunning()).toBe(false);
    expect(loadCompanionPrefs(storage).ambient).toBe(false);

    expect(controller.quotes.speak()).toBe(true);
    expect(shell.querySelector(".pinkie-buddy__bubble")?.classList.contains("is-quote")).toBe(true);
    controller.setPref("quotes", false);
    expect(shell.querySelector(".pinkie-buddy__bubble")?.classList.contains("is-shown")).toBe(
      false,
    );
    expect(loadCompanionPrefs(storage).quotes).toBe(false);

    // Wait for pageSettled (> 1500ms) so rig attaches
    perfNow = 2000;
    controller.beat();
    expect(rigFactory).toHaveBeenCalledOnce();

    // Typing -> working -> happy transitions
    ta.focus();
    ta.value = "hello";
    controller.beat();
    expect(controller.getState()).toBe("typing");

    controller.setPref("narrate", true);
    const processEl = document.createElement("div");
    processEl.className = "pinkie-process";
    const summaryEl = document.createElement("div");
    summaryEl.className = "chat-tool-msg-summary";
    summaryEl.textContent = "run pytest suite";
    processEl.append(summaryEl);
    document.body.append(processEl);

    sendBtn.classList.add("chat-send-btn--stop");
    now += 3000;
    controller.beat();
    expect(controller.getState()).toBe("working");
    expect(shell.querySelector(".pinkie-buddy__caption")?.textContent).toBe("碧琪在跑测试");

    // Turning off narrate hides caption immediately
    controller.setPref("narrate", false);
    expect(shell.querySelector(".pinkie-buddy__caption")?.classList.contains("is-shown")).toBe(
      false,
    );

    // Run ends -> happy state
    sendBtn.classList.remove("chat-send-btn--stop");
    ta.blur();
    controller.beat();
    expect(controller.getState()).toBe("happy");
    expect(mockRigImpulse).toHaveBeenCalledWith("hop");

    // Idle past sleepyAfterMs -> sleepy, then waking emits wake impulse & floatMark
    now += 10_000;
    controller.beat();
    expect(controller.getState()).toBe("sleepy");

    controller.setState("rest");
    expect(mockRigImpulse).toHaveBeenCalledWith("wake");
    expect(floatMark).toHaveBeenCalledOnce();

    // Speech bubble & Escape dismissal
    controller.say("你好呀", { sticky: true });
    expect(shell.querySelector(".pinkie-buddy__bubble")?.classList.contains("is-shown")).toBe(true);
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    expect(shell.querySelector(".pinkie-buddy__bubble")?.classList.contains("is-shown")).toBe(
      false,
    );

    // Focus timer countdown & completion
    controller.startFocus();
    expect(document.documentElement.hasAttribute("data-pinkie-focus")).toBe(true);
    now += 30_000;
    controller.beat();
    expect(shell.querySelector(".pinkie-buddy__caption")?.textContent).toBe("专注 0:30");
    now += 35_000;
    controller.beat();
    expect(controller.getFocusState()).toBeNull();
    expect(document.documentElement.hasAttribute("data-pinkie-focus")).toBe(false);
    expect(controller.getState()).toBe("happy");

    // Mode transition pauses & resumes rig
    window.dispatchEvent(new Event("laolao:mode-transition-start"));
    expect(mockRigPause).toHaveBeenCalledWith(true);
    window.dispatchEvent(new Event("laolao:mode-transition-finished"));
    expect(mockRigPause).toHaveBeenCalledWith(false);

    // Suspend & resume (Metre quiet mode)
    controller.suspend();
    expect(controller.isSuspended()).toBe(true);
    expect(mockRigDestroy).toHaveBeenCalledOnce();
    expect(controller.getRig()).toBeNull();

    controller.resume();
    expect(controller.isSuspended()).toBe(false);
    expect(rigFactory).toHaveBeenCalledTimes(2);

    // 轻量模式 releases the rig and the ambient canvas, and neither comes back until it is off.
    // The canvas comes back 300ms after the mode change finished above.
    vi.advanceTimersByTime(300);
    controller.setPref("ambient", true);
    expect(controller.ambient.isRunning()).toBe(true);
    document.documentElement.setAttribute("data-pinkie-lite-mode", "");
    window.dispatchEvent(new Event("pinkie:lite-change"));
    expect(mockRigDestroy).toHaveBeenCalledTimes(2);
    expect(controller.getRig()).toBeNull();
    controller.beat();
    expect(rigFactory).toHaveBeenCalledTimes(2);
    expect(controller.ambient.isRunning()).toBe(false);
    document.documentElement.removeAttribute("data-pinkie-lite-mode");
    window.dispatchEvent(new Event("pinkie:lite-change"));
    expect(rigFactory).toHaveBeenCalledTimes(3);
    expect(controller.ambient.isRunning()).toBe(true);

    // 减少动效 stops the rig and the ambient canvas the moment it is switched, and back.
    reduced = true;
    window.dispatchEvent(new Event("pinkie:motion-change"));
    expect(mockRigDestroy).toHaveBeenCalledTimes(3);
    expect(controller.getRig()).toBeNull();
    expect(controller.ambient.isRunning()).toBe(false);
    reduced = false;
    window.dispatchEvent(new Event("pinkie:motion-change"));
    expect(rigFactory).toHaveBeenCalledTimes(4);
    expect(controller.ambient.isRunning()).toBe(true);

    // 画布清晰度 rebuilds the rig so it redraws at the new resolution at once.
    window.dispatchEvent(
      new CustomEvent("pinkie:tuning-change", { detail: { keys: ["render.pixelRatio"] } }),
    );
    expect(mockRigDestroy).toHaveBeenCalledTimes(4);
    expect(rigFactory).toHaveBeenCalledTimes(5);

    // Destroy removes all created DOM, attributes, observers, rig, and listeners
    controller.destroy();
    expect(shell.querySelector(".pinkie-buddy")).toBeNull();
    expect(shell.querySelector(".pinkie-focus-track")).toBeNull();
    expect(card.querySelector(".pinkie-ambient")).toBeNull();
    expect(document.documentElement.hasAttribute("data-pinkie-running")).toBe(false);
    expect(mockRigDestroy).toHaveBeenCalledTimes(5);

    // No leaked listeners after destroy
    const pauseCallsBefore = mockRigPause.mock.calls.length;
    window.dispatchEvent(new Event("laolao:mode-transition-start"));
    expect(mockRigPause).toHaveBeenCalledTimes(pauseCallsBefore);
  });

  it("opens and closes menu per mode, cancels stale helper requests on Escape, and suppresses ambient in Metre or reduced-motion", async () => {
    const card = document.createElement("div");
    card.className = "card chat";
    const shell = document.createElement("div");
    shell.className = "agent-chat__composer-shell";
    const combo = document.createElement("div");
    combo.className = "agent-chat__composer-combobox";
    const ta = document.createElement("textarea");
    ta.value = "帮我写个工具";
    combo.append(ta);
    shell.append(combo);
    card.append(shell);
    document.body.append(card);

    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation((type) =>
      type === "2d" ? createMock2DContext() : null,
    );

    let mode: "chat" | "unrestricted" | "metre" = "chat";
    let reduced = false;
    let resolveRpc: ((value: unknown) => void) | null = null;
    const gwRequest = vi.fn<
      (method: string, params?: Record<string, unknown>, timeoutMs?: number) => Promise<unknown>
    >(
      () =>
        new Promise((resolve) => {
          resolveRpc = resolve;
        }),
    );

    const controller = createCompanionController({
      storage: createMemoryStorage(),
      getMode: () => mode,
      gwRequest,
      isReducedMotion: () => reduced,
      rigFactory: () => null,
      rigWarmer: () => {},
    });
    cleanups.push(() => controller.destroy());
    controller.start();

    // Normal mode menu includes "帮我说清楚"
    controller.toggleMenu();
    const menuEl = document.querySelector<HTMLElement>(".pinkie-buddy__menu");
    expect(menuEl?.classList.contains("is-shown")).toBe(true);
    expect(menuEl?.textContent).toContain("帮我说清楚");
    controller.hideMenu();
    expect(menuEl?.classList.contains("is-shown")).toBe(false);

    // Unrestricted mode menu uses legacy "帮我把问题问清楚"
    mode = "unrestricted";
    controller.toggleMenu();
    expect(menuEl?.textContent).toContain("帮我把问题问清楚");

    // Outside click closes menu
    document.body.click();
    expect(menuEl?.classList.contains("is-shown")).toBe(false);

    // Stale async clarify card cancelled by Escape never overwrites bubble
    mode = "chat";
    controller.beat();
    const clarifyPromise = controller.clarifyFlow();
    expect(controller.getState()).toBe("working");
    expect(shell.querySelector(".pinkie-buddy__bubble")?.classList.contains("is-card")).toBe(true);
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    expect(controller.getState()).toBe("rest");
    expect(shell.querySelector(".pinkie-buddy__bubble")?.classList.contains("is-shown")).toBe(
      false,
    );
    const finishClarify = resolveRpc as ((value: unknown) => void) | null;
    finishClarify?.({ clarify: demoClarifyResult("帮我写个工具") });
    await clarifyPromise;
    expect(shell.querySelector(".pinkie-buddy__bubble")?.classList.contains("is-shown")).toBe(
      false,
    );

    // Stale async explain cancelled by mode switch never overwrites bubble
    const explainPromise = controller.explain("WebGL");
    expect(controller.getState()).toBe("working");
    mode = "unrestricted";
    controller.beat();
    const finishExplain = resolveRpc as ((value: unknown) => void) | null;
    finishExplain?.({ text: "迟到的回答" });
    await explainPromise;
    expect(shell.querySelector(".pinkie-buddy__bubble")?.classList.contains("is-shown")).toBe(
      false,
    );

    // Reduced motion suppresses ambient
    reduced = true;
    controller.ambient.sync();
    expect(controller.ambient.isRunning()).toBe(false);

    // Metre mode suppresses ambient and ask-selection action
    reduced = false;
    mode = "metre";
    controller.ambient.sync();
    expect(controller.ambient.isRunning()).toBe(false);
    const askAction = controller.createAskSelectionAction();
    expect(askAction.when({ text: "WebGL" })).toBe(false);
    mode = "chat";
    expect(askAction.when({ text: "WebGL" })).toBe(true);
    expect(askAction.when({ text: "WebGL", desk: true })).toBe(false);
  });
});

describe("K6-20 CSS and module hygiene invariants", () => {
  it("keeps startup-home.css free of light-dark() and !important with balanced braces and key selectors", () => {
    const css = readFileSync(path.join(stylesDir, "startup-home.css"), "utf8");
    expect(css).not.toContain("light-dark(");
    expect(css).not.toContain("!important");
    expect(checkBalancedBraces(css).balanced).toBe(true);
    expect(css).toContain('[data-theme-mode="light"]');
    expect(css).toContain('[data-theme-mode="dark"]');
    expect(css).toContain(".laolao-startup-home");
    expect(css).toContain(".laolao-startup-home__recent");
    expect(css).toContain(".laolao-startup-home__item");
    expect(css).toContain(".laolao-startup-home__icon");
    expect(css).toContain(".agent-chat__welcome");
    expect(css).toContain("prefers-reduced-motion: reduce");
  });

  it("keeps companion.css free of light-dark() and !important with balanced braces and key selectors", () => {
    const css = readFileSync(path.join(stylesDir, "companion.css"), "utf8");
    expect(css).not.toContain("light-dark(");
    expect(css).not.toContain("!important");
    expect(checkBalancedBraces(css).balanced).toBe(true);
    expect(css).toContain('[data-theme-mode="light"]');
    expect(css).toContain('[data-theme-mode="dark"]');
    expect(css).toContain(".pinkie-buddy");
    expect(css).toContain(".pinkie-buddy__figure");
    expect(css).toContain(".pinkie-buddy__rig");
    expect(css).toContain(".pinkie-buddy__bubble");
    expect(css).toContain(".pinkie-buddy__menu");
    expect(css).toContain(".pinkie-buddy__caption");
    expect(css).toContain(".pinkie-buddy-settings");
    expect(css).toContain(".pinkie-ambient");
    expect(css).toContain(".pinkie-burst");
    expect(css).toContain(".pinkie-focus-track");
    expect(css).toContain('.pq[data-m="chat"]');
    expect(css).toContain('.pq[data-m="project"]');
    expect(css).toContain('.pq[data-m="thinking"]');
    expect(css).toContain('.pq[data-m="learning"]');
    expect(css).toContain('.pq[data-m="unrestricted"]');
    expect(css).toContain("prefers-reduced-motion: reduce");
  });

  it("keeps all companion TS modules free of MutationObserver and window.__ globals", () => {
    const files = [
      "startup-home-data.ts",
      "startup-home-controller.ts",
      "startup-home-live.ts",
      "buddy-rig.ts",
      "companion-controller.ts",
    ];
    for (const file of files) {
      const source = readFileSync(path.join(here, file), "utf8");
      expect(source).not.toContain("MutationObserver");
      expect(source).not.toContain("window.__");
    }
  });
});
