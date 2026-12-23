import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import { encodeDesktopAppIcon, installDesktopApps } from "./desktop-apps-boot.ts";

type Bag = Record<string, unknown>;

interface CallLog {
  readonly mock: { readonly calls: readonly (readonly unknown[])[] };
}

interface AppEntry {
  readonly id: string;
  readonly name: string;
}

const LEGACY_SELECTOR = 'script[src*="/laolao-desktop-apps.js"]';
const SETTINGS_READY = "pinkie:settings-ready";
const ART_VIEWER = "pinkie:art-viewer";
const APPS: readonly AppEntry[] = [
  { id: "notes", name: "便签" },
  { id: "clock", name: "World Clock" },
];

const globals = (): Bag => window as unknown as Bag;

const pinkie = (): Bag | undefined => {
  const value = globals()["Pinkie"];
  return typeof value === "object" && value !== null ? (value as Bag) : undefined;
};

const publishedApi = (): unknown => pinkie()?.["desktopApps"];

const hasDispose = (value: unknown): value is { dispose: () => void } =>
  typeof value === "object" && value !== null && typeof (value as Bag)["dispose"] === "function";

const tracked = new Set<unknown>();

const track = <T>(value: T): T => {
  if (value !== null && value !== undefined) {
    tracked.add(value);
  }
  return value;
};

const flush = (): Promise<void> =>
  new Promise((done) => {
    setTimeout(done, 0);
  });

const setReadyState = (state: DocumentReadyState): void => {
  Object.defineProperty(document, "readyState", { configurable: true, get: () => state });
};

const spyListeners = (): { add: CallLog[]; remove: CallLog[] } => ({
  add: [vi.spyOn(window, "addEventListener"), vi.spyOn(document, "addEventListener")],
  remove: [vi.spyOn(window, "removeEventListener"), vi.spyOn(document, "removeEventListener")],
});

const countType = (spies: readonly CallLog[], type: string): number =>
  spies.reduce((total, spy) => total + spy.mock.calls.filter((call) => call[0] === type).length, 0);

const countAll = (spies: readonly CallLog[]): number =>
  spies.reduce((total, spy) => total + spy.mock.calls.length, 0);

const installNative = (): {
  postMessage: ReturnType<typeof vi.fn>;
  gwRequest: ReturnType<typeof vi.fn<(method: string) => Promise<unknown>>>;
} => {
  const postMessage = vi.fn();
  globals()["webkit"] = { messageHandlers: { pinkieNative: { postMessage } } };
  const gwRequest = vi.fn<(method: string) => Promise<unknown>>((method) =>
    Promise.resolve(method === "pinkie.apps.list" ? { apps: APPS } : {}),
  );
  globals()["__laolaoSidebar"] = { gwRequest };
  return { postMessage, gwRequest };
};

const appsListCalls = (gwRequest: CallLog): number =>
  gwRequest.mock.calls.filter((call) => call[0] === "pinkie.apps.list").length;

const mountSettings = (): HTMLElement => {
  const settings = document.createElement("div");
  settings.className = "settings";
  const scroll = document.createElement("div");
  scroll.className = "settings-scroll";
  const section = document.createElement("section");
  section.className = "settings-section";
  section.textContent = "existing";
  scroll.append(section);
  settings.append(scroll);
  document.body.append(settings);
  return scroll;
};

const dispatchSettingsReady = (scroll: HTMLElement): void => {
  window.dispatchEvent(new CustomEvent(SETTINGS_READY, { detail: scroll }));
};

const mountArtViewer = (): { viewer: HTMLElement; actions: HTMLElement } => {
  const viewer = document.createElement("div");
  viewer.className = "art-viewer";
  const actions = document.createElement("div");
  actions.className = "art-viewer-actions";
  const existing = document.createElement("button");
  existing.className = "existing-action";
  existing.textContent = "关闭";
  actions.append(existing);
  viewer.append(actions);
  document.body.append(viewer);
  return { viewer, actions };
};

const dispatchArtViewer = (_viewer: HTMLElement, actions: HTMLElement, kind: string): void => {
  window.dispatchEvent(
    new CustomEvent(ART_VIEWER, {
      detail: {
        item: { id: "a1", kind, title: "Demo", html: "<!doctype html><p>hi</p>" },
        actions,
      },
    }),
  );
};

/** Real boot order: install while interactive, then DOMContentLoaded, then load. */
const activate = (): ReturnType<typeof installDesktopApps> => {
  setReadyState("interactive");
  const handle = track(installDesktopApps());
  document.dispatchEvent(new Event("DOMContentLoaded", { bubbles: true }));
  setReadyState("complete");
  window.dispatchEvent(new Event("load"));
  track(publishedApi());
  return handle;
};

afterEach(() => {
  for (const target of tracked) {
    try {
      if (hasDispose(target)) {
        target.dispose();
      }
    } catch {
      // Already disposed by the test itself.
    }
  }
  tracked.clear();
  for (const script of document.querySelectorAll(LEGACY_SELECTOR)) {
    script.remove();
  }
  document.body.innerHTML = "";
  Reflect.deleteProperty(document, "readyState");
  Reflect.deleteProperty(window, "Pinkie");
  Reflect.deleteProperty(window, "webkit");
  Reflect.deleteProperty(window, "pinkieNative");
  delete globals()["__laolaoSidebar"];
  vi.restoreAllMocks();
});

describe("desktop icon native PNG encoding", () => {
  it("returns a valid data URL without invoking the encoder fallback", async () => {
    const canvas = document.createElement("canvas");
    vi.spyOn(canvas, "toDataURL").mockReturnValue("data:image/png;base64,AQID");
    const toBlob = vi.spyOn(canvas, "toBlob");
    expect(await encodeDesktopAppIcon(canvas)).toBe("data:image/png;base64,AQID");
    expect(toBlob).not.toHaveBeenCalled();
  });

  it("uses the bundled PNG encoder for the WebKit data:, fallback", async () => {
    const canvas = document.createElement("canvas");
    const asset = vi.fn(() => {
      throw new Error("legacy asset requested");
    });
    vi.stubGlobal("__pinkieAsset", asset);
    try {
      vi.spyOn(canvas, "toDataURL").mockReturnValue("data:,");
      const toBlob = vi
        .spyOn(canvas, "toBlob")
        .mockImplementation(function (this: HTMLCanvasElement, callback) {
          expect(this).toBe(canvas);
          callback(new Blob([new Uint8Array([1, 2, 3])], { type: "image/png" }));
        });
      expect(await encodeDesktopAppIcon(canvas)).toBe("data:image/png;base64,AQID");
      expect(toBlob).toHaveBeenCalledTimes(1);
      expect(asset).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("packs canvas pixels into a PNG when both WebKit encoders fail", async () => {
    const canvas = document.createElement("canvas");
    canvas.width = 2;
    canvas.height = 1;
    vi.spyOn(canvas, "toDataURL").mockReturnValue("data:,");
    vi.spyOn(canvas, "toBlob").mockImplementation((callback) => callback(null));
    const getImageData = vi.fn(() => ({
      width: 2,
      height: 1,
      data: new Uint8ClampedArray([255, 0, 0, 255, 0, 255, 0, 255]),
      colorSpace: "srgb",
    }));
    vi.spyOn(canvas, "getContext").mockReturnValue({
      getImageData,
    } as unknown as CanvasRenderingContext2D);
    const url = await encodeDesktopAppIcon(canvas);
    expect(url).toMatch(/^data:image\/png;base64,/);
    const bytes = Uint8Array.from(atob(url.split(",")[1]), (char) => char.charCodeAt(0));
    expect(Array.from(bytes.subarray(0, 8))).toEqual([137, 80, 78, 71, 13, 10, 26, 10]);
    const view = new DataView(bytes.buffer);
    expect(view.getUint32(16)).toBe(2);
    expect(view.getUint32(20)).toBe(1);
    expect(getImageData).toHaveBeenCalledWith(0, 0, 2, 1);
  });
});

describe("installDesktopApps", () => {
  it("yields to a pre-existing window.Pinkie.desktopApps and preserves it", () => {
    const existing = Object.freeze({ version: "legacy" });
    globals()["Pinkie"] = { desktopApps: existing };
    const spies = spyListeners();

    expect(installDesktopApps()).toBeNull();
    expect(publishedApi()).toBe(existing);
    expect(countType(spies.add, SETTINGS_READY)).toBe(0);
    expect(countType(spies.add, ART_VIEWER)).toBe(0);
  });

  it("returns null for a second install while active without mutating or throwing", () => {
    installNative();
    expect(activate()).not.toBeNull();
    const host = pinkie();
    const api = publishedApi();
    const keys = host === undefined ? [] : Object.keys(host);
    const spies = spyListeners();

    let second: unknown = "unset";
    expect(() => {
      second = installDesktopApps();
    }).not.toThrow();

    expect(second).toBeNull();
    expect(pinkie()).toBe(host);
    expect(publishedApi()).toBe(api);
    expect(host === undefined ? [] : Object.keys(host)).toEqual(keys);
    expect(countAll(spies.add)).toBe(0);
    expect(countAll(spies.remove)).toBe(0);
  });

  it("yields to the legacy script injected before DOMContentLoaded", async () => {
    const { gwRequest } = installNative();
    const scroll = mountSettings();
    const before = scroll.outerHTML;
    const spies = spyListeners();

    setReadyState("interactive");
    track(installDesktopApps());
    const legacy = document.createElement("script");
    legacy.src = "/laolao-desktop-apps.js?v=1";
    document.head.append(legacy);
    document.dispatchEvent(new Event("DOMContentLoaded", { bubbles: true }));
    setReadyState("complete");
    window.dispatchEvent(new Event("load"));

    expect(publishedApi()).toBeUndefined();
    expect(countType(spies.add, SETTINGS_READY)).toBe(0);
    expect(countType(spies.add, ART_VIEWER)).toBe(0);

    dispatchSettingsReady(scroll);
    await flush();

    expect(scroll.outerHTML).toBe(before);
    expect(document.querySelector(".pk-apps-card")).toBeNull();
    expect(appsListCalls(gwRequest)).toBe(0);
  });

  it("activates exactly once across DOMContentLoaded and repeated load events", async () => {
    installNative();
    const scroll = mountSettings();
    const spies = spyListeners();

    expect(activate()).not.toBeNull();

    const api = publishedApi();
    expect(typeof api).toBe("object");
    expect(api).not.toBeNull();
    expect(Object.isFrozen(api)).toBe(true);

    const settingsAdds = countType(spies.add, SETTINGS_READY);
    const artAdds = countType(spies.add, ART_VIEWER);
    expect(settingsAdds).toBeGreaterThan(0);
    expect(artAdds).toBeGreaterThan(0);

    window.dispatchEvent(new Event("load"));

    expect(countType(spies.add, SETTINGS_READY)).toBe(settingsAdds);
    expect(countType(spies.add, ART_VIEWER)).toBe(artAdds);
    expect(publishedApi()).toBe(api);

    dispatchSettingsReady(scroll);
    await vi.waitFor(() => {
      expect(document.querySelectorAll(".pk-apps-card")).toHaveLength(1);
    });
    await flush();
    expect(document.querySelectorAll(".pk-apps-card")).toHaveLength(1);
  });

  it("mounts the apps card on settings-ready with native and dispose() tears it down", async () => {
    const { gwRequest } = installNative();
    const scroll = mountSettings();
    const spies = spyListeners();
    const handle = activate();

    dispatchSettingsReady(scroll);
    await vi.waitFor(() => {
      expect(document.querySelector(".pk-apps-card")?.textContent).toContain(APPS[0]!.name);
    });

    const card = document.querySelector(".pk-apps-card");
    for (const app of APPS) {
      expect(card?.textContent).toContain(app.name);
    }
    expect(appsListCalls(gwRequest)).toBeGreaterThan(0);

    const target = hasDispose(handle) ? handle : publishedApi();
    expect(hasDispose(target)).toBe(true);
    if (hasDispose(target)) {
      target.dispose();
    }

    expect(document.querySelector(".pk-apps-card")).toBeNull();
    expect(countType(spies.remove, SETTINGS_READY)).toBeGreaterThanOrEqual(
      countType(spies.add, SETTINGS_READY),
    );
    expect(countType(spies.remove, ART_VIEWER)).toBeGreaterThanOrEqual(
      countType(spies.add, ART_VIEWER),
    );

    const callsAfterDispose = appsListCalls(gwRequest);
    dispatchSettingsReady(scroll);
    const { viewer, actions } = mountArtViewer();
    dispatchArtViewer(viewer, actions, "html");
    await flush();

    expect(document.querySelector(".pk-apps-card")).toBeNull();
    expect(document.querySelector(".pk-apps-install")).toBeNull();
    expect(appsListCalls(gwRequest)).toBe(callsAfterDispose);
  });

  it("prepends the install button for html artifacts only", async () => {
    installNative();
    activate();
    const { viewer, actions } = mountArtViewer();

    dispatchArtViewer(viewer, actions, "image");
    await flush();
    expect(document.querySelector(".pk-apps-install")).toBeNull();

    dispatchArtViewer(viewer, actions, "html");
    await vi.waitFor(() => {
      expect(document.querySelector(".pk-apps-install")).not.toBeNull();
    });

    const button = document.querySelector(".pk-apps-install");
    expect(button?.tagName).toBe("BUTTON");
    expect(button?.textContent).toContain("装到桌面");
    expect(button?.parentElement?.firstElementChild).toBe(button);
    expect(document.querySelector(".existing-action")).not.toBeNull();
  });

  it("does not mount the apps card without a native bridge", async () => {
    const gwRequest = vi.fn<(method: string) => Promise<unknown>>(() =>
      Promise.resolve({ apps: APPS }),
    );
    globals()["__laolaoSidebar"] = { gwRequest };
    const scroll = mountSettings();
    const before = scroll.outerHTML;
    activate();

    dispatchSettingsReady(scroll);
    await flush();

    expect(document.querySelector(".pk-apps-card")).toBeNull();
    expect(scroll.outerHTML).toBe(before);
    expect(appsListCalls(gwRequest)).toBe(0);
  });

  it("keeps the stylesheet imported and free of forbidden CSS overrides", () => {
    const here = dirname(fileURLToPath(import.meta.url));
    const css = readFileSync(resolve(here, "../../styles/chat/desktop-apps.css"), "utf8");
    const entry = readFileSync(resolve(here, "../../styles.css"), "utf8");
    const entryRules = entry.replace(/\/\*[\s\S]*?\*\//g, "");

    expect(entryRules).toMatch(
      /@import\s+(?:url\(\s*)?["']\.\/styles\/chat\/desktop-apps\.css["']/,
    );
    expect(css.trim().length).toBeGreaterThan(0);
    expect(css).not.toMatch(/!\s*important/i);
    expect(css).not.toContain(":host-context");
  });
});
