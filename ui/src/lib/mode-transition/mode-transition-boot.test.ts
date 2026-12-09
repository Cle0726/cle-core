/* @vitest-environment jsdom */
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installModeTransitionFx } from "./mode-transition-boot.ts";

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
