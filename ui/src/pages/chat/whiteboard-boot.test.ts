import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installWhiteboard } from "./whiteboard-boot.ts";
import { syncWorkspaceRailEntries } from "./workspace-rail-entries.ts";

interface WhiteboardApi {
  open: () => unknown;
  close: () => unknown;
  toggle: () => unknown;
  isOpen: () => boolean;
  exportPng: () => unknown;
  allowed: (key: string) => boolean;
}

interface PinkieNs {
  whiteboard?: WhiteboardApi | Record<string, unknown>;
  domWatch?: { poll: (...args: unknown[]) => unknown };
  [key: string]: unknown;
}

type TestWin = Window & { Pinkie?: PinkieNs } & Record<string, unknown>;

type Handle = NonNullable<ReturnType<typeof installWhiteboard>>;

const w = window as unknown as TestWin;
const DUNDER_KEYS = ["__laolaoSidebar", "__pinkieQuiet"] as const;
const THINKING_KEY = "agent:thinking:wb-1";

let originalUrl = "";
let hadPinkie = false;
let originalPinkie: PinkieNs | undefined;
let savedDunders: Array<{ key: string; had: boolean; value: unknown }> = [];
let handles: Handle[] = [];
let pollCallbacks: Array<() => unknown> = [];
let stop: () => void;
let poll: (...args: unknown[]) => unknown;

function install(options: Parameters<typeof installWhiteboard>[0] = {}): Handle | null {
  const handle = installWhiteboard({
    entryPollMs: 50,
    now: () => new Date("2026-12-08T06:00:00Z"),
    ...options,
  });
  if (handle) {
    handles.push(handle);
  }
  return handle;
}

function api(): WhiteboardApi {
  const board = w.Pinkie?.whiteboard as WhiteboardApi | undefined;
  if (!board) {
    throw new Error("window.Pinkie.whiteboard is not published");
  }
  return board;
}

async function tick(handle: Handle | null): Promise<void> {
  for (const fn of pollCallbacks) {
    await fn();
  }
  await (handle as unknown as { syncEntry?: () => unknown } | null)?.syncEntry?.();
  await Promise.resolve();
}

function isShown(el: HTMLElement | null): boolean {
  if (!el || !el.isConnected || el.hidden) {
    return false;
  }
  return el.style.display !== "none" && !el.hasAttribute("hidden");
}

function dunderGlobals(): string[] {
  return Object.getOwnPropertyNames(window)
    .filter((key) => key.startsWith("__"))
    .toSorted();
}

function mountPane(sessionKey: string): HTMLElement {
  const pane = document.createElement("openclaw-chat-pane");
  (pane as unknown as { state: { sessionKey: string } }).state = { sessionKey };
  document.body.append(pane);
  return pane;
}

beforeEach(() => {
  originalUrl = `${location.pathname}${location.search}${location.hash}`;
  hadPinkie = Object.hasOwn(window, "Pinkie");
  originalPinkie = w.Pinkie;
  savedDunders = DUNDER_KEYS.map((key) => ({
    key,
    had: Object.hasOwn(window, key),
    value: w[key],
  }));
  for (const key of DUNDER_KEYS) {
    Reflect.deleteProperty(w, key);
  }
  handles = [];
  pollCallbacks = [];
  stop = vi.fn();
  const pollHandle = Object.assign(() => stop(), { stop: () => stop() });
  poll = vi.fn((...args: unknown[]) => {
    for (const arg of args) {
      if (typeof arg === "function") {
        pollCallbacks.push(arg as () => unknown);
      }
    }
    return pollHandle;
  });
  w.Pinkie = { domWatch: { poll } };
});

afterEach(() => {
  for (const handle of handles) {
    handle.dispose();
  }
  handles = [];
  for (const el of document.querySelectorAll(
    ".pk-whiteboard, .pk-whiteboard__scrim, .pk-whiteboard-entry, openclaw-chat-pane",
  )) {
    el.remove();
  }
  if (hadPinkie) {
    w.Pinkie = originalPinkie;
  } else {
    Reflect.deleteProperty(w, "Pinkie");
  }
  for (const { key, had, value } of savedDunders) {
    if (had) {
      w[key] = value;
    } else {
      Reflect.deleteProperty(w, key);
    }
  }
  history.replaceState(null, "", originalUrl);
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("installWhiteboard", () => {
  it("publishes a frozen window.Pinkie.whiteboard without new __ globals and polls via domWatch", () => {
    const before = dunderGlobals();
    const handle = install();

    expect(handle).not.toBeNull();
    const board = api();
    expect(Object.isFrozen(board)).toBe(true);
    for (const name of ["open", "close", "toggle", "isOpen", "exportPng", "allowed"] as const) {
      expect(typeof board[name]).toBe("function");
    }
    expect(dunderGlobals()).toEqual(before);
    expect(poll).toHaveBeenCalledWith(expect.any(Function), 50, { pauseWhenHidden: true });
  });

  it("releases named quiet timers and never polls while hidden or disposed", async () => {
    history.replaceState(null, "", `?session=${THINKING_KEY}`);
    w.Pinkie = {};
    const active = new Map<string, () => void>();
    const interval = vi.fn((name: string, fn: () => void) => {
      active.set(name, fn);
      return true;
    });
    const unregister = vi.fn((name: string) => active.delete(name));
    w["__pinkieQuiet"] = { interval, unregister };
    const hidden = vi.spyOn(document, "hidden", "get").mockReturnValue(false);
    const raw = vi.spyOn(window, "setInterval");
    const request = vi.fn(async () => ({ ok: true, rev: 0, items: [] }));
    const handle = install({ request })!;
    expect([...active.keys()]).toEqual(["whiteboard-entry"]);
    await expect(api().open()).resolves.toBe(true);
    expect([...active.keys()]).toEqual(["whiteboard-entry", "whiteboard-content"]);
    expect(request).toHaveBeenCalledTimes(1);
    const entryTick = active.get("whiteboard-entry")!;
    const contentTick = active.get("whiteboard-content")!;
    hidden.mockReturnValue(true);
    entryTick();
    contentTick();
    expect(request).toHaveBeenCalledTimes(1);
    hidden.mockReturnValue(false);
    contentTick();
    expect(request).toHaveBeenCalledTimes(2);
    await Promise.resolve();
    api().close();
    expect([...active.keys()]).toEqual(["whiteboard-entry"]);
    contentTick();
    expect(request).toHaveBeenCalledTimes(2);
    handle.dispose();
    expect(active.size).toBe(0);
    expect(unregister.mock.calls).toEqual([["whiteboard-content"], ["whiteboard-entry"]]);
    entryTick();
    contentTick();
    expect(document.querySelector(".pk-whiteboard-entry")).toBeNull();
    expect(request).toHaveBeenCalledTimes(2);
    expect(raw).not.toHaveBeenCalled();
  });

  it("renders and loads once without any shared scheduler instead of creating a raw interval", async () => {
    w.Pinkie = {};
    history.replaceState(null, "", `?session=${THINKING_KEY}`);
    mountPane(THINKING_KEY);
    const raw = vi.spyOn(window, "setInterval");
    const request = vi.fn(async () => ({ ok: true, rev: 0, items: [] }));
    const handle = install({ request })!;
    expect(isShown(document.querySelector<HTMLElement>(".pk-whiteboard-entry"))).toBe(true);
    await expect(api().open()).resolves.toBe(true);
    expect(request).toHaveBeenCalledTimes(1);
    handle.dispose();
    expect(raw).not.toHaveBeenCalled();
  });

  it("stays inert when a legacy window.Pinkie.whiteboard already exists", () => {
    const legacy = { legacy: true };
    w.Pinkie = { domWatch: { poll }, whiteboard: legacy };

    expect(install()).toBeNull();
    expect(w.Pinkie?.whiteboard).toBe(legacy);
    expect(poll).not.toHaveBeenCalled();
    expect(document.querySelector(".pk-whiteboard-entry")).toBeNull();
  });

  it("allows thinking, learning, project, and metre sessions on gateway and 32-hex keys on roundtable", () => {
    const gateway = install({ host: "gateway" });
    expect(api().allowed("agent:thinking:wb-1")).toBe(true);
    expect(api().allowed("agent:learning:wb-1")).toBe(true);
    expect(api().allowed("agent:project:wb-1")).toBe(true);
    expect(api().allowed("agent:metre:wb-1")).toBe(true);
    expect(api().allowed("agent:main:wb-1")).toBe(false);
    expect(api().allowed("agent:unrestricted:wb-1")).toBe(false);

    gateway?.dispose();
    handles = handles.filter((h) => h !== gateway);

    install({ host: "roundtable" });
    expect(api().allowed("0123456789abcdef0123456789abcdef")).toBe(true);
    expect(api().allowed("agent:main:wb-1")).toBe(false);
  });

  it("shows the entry button for thinking, learning, and project chat panes and mounts inside the workspace rail", async () => {
    const rail = document.createElement("aside");
    rail.className = "chat-workspace-rail chat-workspace-rail--collapsed";
    const browser = document.createElement("button");
    browser.id = "laolao-browser-workspace-entry";
    const party = document.createElement("button");
    party.id = "pinkie-party-entry";
    rail.append(browser, party);
    document.body.append(rail);

    const pane = mountPane("agent:learning:demo-1");
    const handle = install();

    await tick(handle);
    const entry = document.querySelector<HTMLElement>("#pinkie-whiteboard-entry");
    expect(entry).not.toBeNull();
    expect(entry?.parentElement).toBe(rail);
    expect(entry?.classList.contains("pk-whiteboard-entry")).toBe(true);
    expect(entry?.classList.contains("is-in-rail")).toBe(true);
    const writes = new MutationObserver(() => {});
    writes.observe(entry!, { attributes: true, attributeFilter: ["class", "aria-expanded"] });
    handle?.controller.syncEntry();
    expect(writes.takeRecords()).toHaveLength(0);
    writes.disconnect();
    expect(entry?.querySelector('svg.pinkie-ic[data-pinkie-ic="whiteboard"]')).not.toBeNull();
    expect(entry?.textContent).toContain("白板");
    expect(Array.from(rail.children, (child) => child.id)).toEqual([
      "laolao-browser-workspace-entry",
      "pinkie-whiteboard-entry",
      "pinkie-party-entry",
    ]);

    (pane as unknown as { state: { sessionKey: string } }).state = {
      sessionKey: "agent:project:demo-1",
    };
    await tick(handle);
    expect(document.querySelector<HTMLElement>("#pinkie-whiteboard-entry")?.parentElement).toBe(
      rail,
    );

    (pane as unknown as { state: { sessionKey: string } }).state = {
      sessionKey: "agent:thinking:demo-1",
    };
    await tick(handle);
    expect(document.querySelector<HTMLElement>("#pinkie-whiteboard-entry")?.parentElement).toBe(
      rail,
    );

    (pane as unknown as { state: { sessionKey: string } }).state = {
      sessionKey: "agent:metre:demo-1",
    };
    await tick(handle);
    expect(document.querySelector<HTMLElement>("#pinkie-whiteboard-entry")?.parentElement).toBe(
      rail,
    );

    (pane as unknown as { state: { sessionKey: string } }).state = {
      sessionKey: "agent:main:demo-1",
    };
    await tick(handle);
    expect(document.querySelector<HTMLElement>("#pinkie-whiteboard-entry")).toBeNull();
    expect(isShown(document.querySelector<HTMLElement>(".pk-whiteboard-entry"))).toBe(false);
    rail.remove();
  });

  it("remounts into the workspace rail immediately when syncWorkspaceRailEntries runs after a rail render", () => {
    const pane = mountPane("agent:learning:sync-1");
    install();

    const rail = document.createElement("aside");
    rail.className = "chat-workspace-rail chat-workspace-rail--collapsed";
    document.body.append(rail);

    syncWorkspaceRailEntries(document);

    const entry = document.querySelector<HTMLElement>("#pinkie-whiteboard-entry");
    expect(entry?.parentElement).toBe(rail);
    const ids = Array.from(rail.children, (child) => child.id);
    expect(ids.indexOf("pinkie-whiteboard-entry")).toBeLessThan(ids.indexOf("pinkie-party-entry"));
    expect(pane.isConnected).toBe(true);
    rail.remove();
  });

  it("uses the product gateway's key field for both loading and saving notes", async () => {
    history.replaceState(null, "", `?session=${THINKING_KEY}`);
    const request = vi.fn(async (_method: string, _params?: unknown) => ({ ok: true, items: [] }));
    install({ request });
    await api().open();
    document.querySelector<HTMLButtonElement>('.pk-whiteboard [data-tool="note"]')!.click();
    document
      .querySelector(".pk-whiteboard__svg")!
      .dispatchEvent(new MouseEvent("pointerdown", { clientX: 120, clientY: 100 }));

    await vi.waitFor(() => expect(request).toHaveBeenCalledTimes(2));
    expect(request).toHaveBeenCalledWith("pinkie.whiteboard.get", { key: THINKING_KEY, since: 0 });
    expect(request).toHaveBeenCalledWith("pinkie.whiteboard.apply", {
      key: THINKING_KEY,
      ops: [expect.objectContaining({ op: "put", baseRev: 0 })],
    });
  });

  it("open() resolves a boolean only after the first snapshot is painted", async () => {
    history.replaceState(null, "", "?session=agent:main:no-board");
    const response = Promise.withResolvers<unknown>();
    const request = vi.fn(() => response.promise);
    install({ request });
    await expect(api().open()).resolves.toBe(false);
    expect(request).not.toHaveBeenCalled();
    history.replaceState(null, "", `?session=${THINKING_KEY}`);
    const settled = vi.fn();
    const opening = Promise.resolve(api().open()).then((value) => {
      settled(value);
      return value;
    });
    await Promise.resolve();
    expect(api().isOpen()).toBe(true);
    expect(request).toHaveBeenCalledWith("pinkie.whiteboard.get", { key: THINKING_KEY, since: 0 });
    expect(settled).not.toHaveBeenCalled();
    response.resolve({
      ok: true,
      rev: 1,
      items: [
        {
          id: "n-first",
          kind: "note",
          rev: 1,
          by: "user",
          updatedAt: 1,
          x: 10,
          y: 10,
          w: 120,
          h: 80,
          text: "初次快照",
          color: "sun",
        },
      ],
    });
    await expect(opening).resolves.toBe(true);
    expect(document.querySelector(".pk-whiteboard")?.textContent).toContain("初次快照");
    expect(settled).toHaveBeenCalledWith(true);
  });

  it("repaints the night palette before an offline gateway poll completes", async () => {
    history.replaceState(null, "", `?session=${THINKING_KEY}`);
    const root = document.documentElement;
    const original = root.getAttribute("data-theme-mode");
    const originalNight = root.getAttribute("data-pinkie-night");
    const bg = () => document.querySelector(".pk-whiteboard__svg > rect")?.getAttribute("fill");
    vi.spyOn(document, "hidden", "get").mockReturnValue(false);
    try {
      root.setAttribute("data-theme-mode", "light");
      root.removeAttribute("data-pinkie-night");
      const request = vi
        .fn()
        .mockResolvedValueOnce({ ok: true, rev: 0, items: [] })
        .mockImplementationOnce(async () => {
          expect(bg()).toBe("#1B1B1E");
          throw new Error("离线");
        });
      const handle = install({ request });
      await expect(api().open()).resolves.toBe(true);
      expect(bg()).toBe("#FBFAF7");
      root.setAttribute("data-theme-mode", "dark");
      await tick(handle);
      expect(request).toHaveBeenCalledTimes(2);
      expect(bg()).toBe("#1B1B1E");
      await vi.waitFor(() => {
        expect(document.querySelector(".pk-whiteboard__status")?.textContent).toContain("离线");
      });
      await expect(api().exportPng()).resolves.toBeNull();
    } finally {
      for (const [name, value] of [
        ["data-theme-mode", original],
        ["data-pinkie-night", originalNight],
      ] as const) {
        if (value === null) {
          root.removeAttribute(name);
        } else {
          root.setAttribute(name, value);
        }
      }
    }
  });

  it("open() fetches via late gwRequest, renders items in SVG, and close() hides the dialog", async () => {
    history.replaceState(null, "", `?session=${THINKING_KEY}`);
    const handle = install();
    await tick(handle);

    const gwRequest = vi.fn(async (_method: string, _params?: unknown) => ({
      ok: true,
      rev: 1,
      items: [
        {
          id: "n1",
          kind: "note",
          rev: 1,
          by: "user",
          updatedAt: 1,
          x: 10,
          y: 10,
          w: 120,
          h: 80,
          text: "灵感便签",
          color: "sun",
        },
        {
          id: "b1",
          kind: "box",
          rev: 1,
          by: "user",
          updatedAt: 1,
          x: 200,
          y: 40,
          w: 100,
          h: 60,
          label: "框",
        },
        {
          id: "i1",
          kind: "ink",
          rev: 1,
          by: "user",
          updatedAt: 1,
          points: [
            [0, 0],
            [10, 10],
            [20, 5],
          ],
          width: 2,
        },
        {
          id: "l1",
          kind: "link",
          rev: 1,
          by: "user",
          updatedAt: 1,
          from: "n1",
          to: "b1",
          label: "",
        },
      ],
    }));
    w["__laolaoSidebar"] = { gwRequest };

    await api().open();
    await vi.waitFor(() => {
      expect(gwRequest).toHaveBeenCalled();
      expect(document.querySelector(".pk-whiteboard")?.textContent).toContain("灵感便签");
    });

    expect(gwRequest.mock.calls[0]?.[0]).toBe("pinkie.whiteboard.get");
    const dialog = document.querySelector<HTMLElement>(".pk-whiteboard");
    expect(dialog?.getAttribute("role")).toBe("dialog");
    const svg = dialog?.querySelector(".pk-whiteboard__svg");
    expect(svg).not.toBeNull();
    expect(svg?.querySelectorAll("*").length ?? 0).toBeGreaterThanOrEqual(4);
    expect(api().isOpen()).toBe(true);

    await api().close();
    expect(api().isOpen()).toBe(false);
    expect(isShown(document.querySelector<HTMLElement>(".pk-whiteboard"))).toBe(false);
  });

  it.each([
    { platform: "MacIntel", userAgent: "Windows desktop", modifier: "⌘" },
    { platform: "Win32", userAgent: "Macintosh", modifier: "Ctrl" },
    { platform: "", userAgent: "iPhone", modifier: "⌘" },
    { platform: "", userAgent: "", modifier: "Ctrl" },
  ])(
    "uses the Product platform precedence for $platform / $userAgent",
    async ({ platform, userAgent, modifier }) => {
      history.replaceState(null, "", `?session=${THINKING_KEY}`);
      vi.spyOn(window.navigator, "platform", "get").mockReturnValue(platform);
      vi.spyOn(window.navigator, "userAgent", "get").mockReturnValue(userAgent);
      install({ request: async () => ({ ok: true, items: [] }) });
      await api().open();
      await vi.waitFor(() => {
        expect(document.querySelector(".pk-whiteboard__status")?.textContent).toContain(
          `${modifier} + 滚轮缩放`,
        );
      });
    },
  );

  it.each(["data-url", "raw-pixels"] as const)(
    "downloads a PNG via the %s fallback when canvas.toBlob returns null",
    async (fallback) => {
      history.replaceState(null, "", `?session=${THINKING_KEY}`);
      const drawImage = vi.fn();
      const scale = vi.fn();
      const getImageData = vi.fn((_x: number, _y: number, width: number, height: number) => ({
        data: new Uint8ClampedArray(width * height * 4).fill(255),
      }));
      vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
        drawImage,
        scale,
        getImageData,
        measureText: (text: string) => ({ width: text.length * 8 }),
      } as unknown as CanvasRenderingContext2D);
      const toBlob = vi
        .spyOn(HTMLCanvasElement.prototype, "toBlob")
        .mockImplementation((callback) => callback(null));
      // Valid 1×1 PNG; browsers can produce a data URL even when toBlob fails.
      const encoded =
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jN1sAAAAASUVORK5CYII=";
      const toDataUrl = vi
        .spyOn(HTMLCanvasElement.prototype, "toDataURL")
        .mockReturnValue(fallback === "data-url" ? `data:image/png;base64,${encoded}` : "data:,");
      vi.spyOn(HTMLImageElement.prototype, "src", "set").mockImplementation(
        function (this: HTMLImageElement) {
          queueMicrotask(() => this.dispatchEvent(new Event("load")));
        },
      );
      const createObjectURL = vi.fn((_blob: Blob) => "blob:whiteboard-test");
      const revokeObjectURL = vi.fn();
      vi.stubGlobal(
        "URL",
        class extends URL {
          static override createObjectURL = createObjectURL;
          static override revokeObjectURL = revokeObjectURL;
        },
      );
      const clicked: Array<{ href: string; filename: string }> = [];
      vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(
        function (this: HTMLAnchorElement) {
          clicked.push({ href: this.href, filename: this.download });
        },
      );

      install({
        request: async () => ({
          ok: true,
          rev: 1,
          items: [
            {
              id: "export-note",
              kind: "note",
              rev: 1,
              by: "user",
              updatedAt: 1,
              x: 10,
              y: 10,
              w: 120,
              h: 80,
              text: "合成 PNG 便签",
              color: "sun",
            },
          ],
        }),
      });
      await api().open();
      await vi.waitFor(() => {
        expect(document.querySelector(".pk-whiteboard")?.textContent).toContain("合成 PNG 便签");
      });
      const exported = await api().exportPng();
      expect(drawImage).toHaveBeenCalledTimes(1);
      expect(toBlob).toHaveBeenCalledWith(expect.any(Function), "image/png");
      expect(toDataUrl).toHaveBeenCalledWith("image/png");
      expect(createObjectURL).toHaveBeenCalledTimes(1);
      const blob = createObjectURL.mock.calls[0]![0];
      expect(exported).toBe(blob);
      expect(blob.type).toBe("image/png");
      const bytes = await new Promise<Uint8Array>((resolveBytes, reject) => {
        const reader = new FileReader();
        reader.addEventListener("load", () =>
          resolveBytes(new Uint8Array(reader.result as ArrayBuffer)),
        );
        reader.addEventListener("error", () => reject(reader.error));
        reader.readAsArrayBuffer(blob);
      });
      expect(bytes.slice(0, 8)).toEqual(Uint8Array.of(137, 80, 78, 71, 13, 10, 26, 10));
      if (fallback === "data-url") {
        expect(bytes).toEqual(
          Uint8Array.from(atob(encoded), (character) => character.charCodeAt(0)),
        );
        expect(getImageData).not.toHaveBeenCalled();
      } else {
        expect(getImageData).toHaveBeenCalledWith(0, 0, 368, 288);
        const ihdr = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
        expect([ihdr.getUint32(16), ihdr.getUint32(20)]).toEqual([368, 288]);
      }
      expect(clicked).toEqual([
        {
          href: "blob:whiteboard-test",
          filename: expect.stringMatching(/^白板-\d{8}-\d{4}\.png$/),
        },
      ]);
      expect(document.querySelector(".pk-whiteboard__status")?.textContent).toBe("已导出 PNG");
      await vi.waitFor(() => expect(revokeObjectURL).toHaveBeenCalledWith("blob:whiteboard-test"));
    },
  );

  it("dispose() tears down dialog, entry and polling, and frees the namespace for reinstall", async () => {
    history.replaceState(null, "", `?session=${THINKING_KEY}`);
    const request = vi.fn(async (_method: string, _params?: unknown) => ({ ok: true, items: [] }));
    const handle = install({ request });
    await tick(handle);
    await api().open();
    await vi.waitFor(() => expect(document.querySelector(".pk-whiteboard")).not.toBeNull());

    handle?.dispose();
    handles = handles.filter((h) => h !== handle);

    expect(document.querySelector(".pk-whiteboard")).toBeNull();
    expect(document.querySelector(".pk-whiteboard-entry")).toBeNull();
    expect(stop).toHaveBeenCalled();
    expect(w.Pinkie?.whiteboard).toBeUndefined();

    expect(install({ request })).not.toBeNull();
    expect(typeof api().open).toBe("function");
  });

  it.each(["backdrop", "Escape", "dispose"])(
    "isolates the page and restores only its own inert state on %s",
    async (dismiss) => {
      history.replaceState(null, "", `?session=${THINKING_KEY}`);
      const page = document.createElement("main");
      const alreadyInert = document.createElement("aside");
      alreadyInert.setAttribute("inert", "");
      const shell = document.createElement("button");
      shell.id = "pinkie-native-window-controls";
      document.body.append(page, alreadyInert, shell);
      try {
        const handle = install({ request: async () => ({ ok: true, items: [] }) });
        const board = api();
        await board.open();
        await board.open();
        const scrim = document.querySelector<HTMLElement>(".pk-whiteboard__scrim");
        expect(scrim).not.toBeNull();
        expect(isShown(scrim)).toBe(true);
        expect(scrim?.getAttribute("aria-hidden")).toBe("true");
        expect(page.hasAttribute("inert")).toBe(true);
        expect(alreadyInert.hasAttribute("inert")).toBe(true);
        expect(shell.hasAttribute("inert")).toBe(false);
        if (dismiss === "backdrop") {
          scrim?.click();
        } else if (dismiss === "Escape") {
          document
            .querySelector(".pk-whiteboard")
            ?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
        } else {
          handle?.dispose();
          expect(scrim?.isConnected).toBe(false);
        }
        expect(board.isOpen()).toBe(false);
        expect(isShown(scrim)).toBe(false);
        expect(page.hasAttribute("inert")).toBe(false);
        expect(alreadyInert.hasAttribute("inert")).toBe(true);
        expect(shell.hasAttribute("inert")).toBe(false);
      } finally {
        page.remove();
        alreadyInert.remove();
        shell.remove();
      }
    },
  );

  it("cannot reopen from a saved API after disposal", async () => {
    const page = mountPane(THINKING_KEY);
    const handle = install({ request: async () => ({ ok: true, items: [] }) });
    const saved = api();
    await saved.open();
    handle?.dispose();
    await saved.open();
    expect(saved.isOpen()).toBe(false);
    expect(document.querySelector(".pk-whiteboard__scrim")).toBeNull();
    expect(page.hasAttribute("inert")).toBe(false);
  });

  it("releases the background and polling when routing detached the open dialog", async () => {
    const page = mountPane(THINKING_KEY);
    const handle = install({ request: async () => ({ ok: true, items: [] }) });
    await api().open();
    const scrim = document.querySelector<HTMLElement>(".pk-whiteboard__scrim");
    expect(isShown(scrim)).toBe(true);
    expect(page.hasAttribute("inert")).toBe(true);
    document.querySelector(".pk-whiteboard")?.remove();
    Object.assign(page, { state: { sessionKey: "agent:main:other" } });
    handle?.controller.syncEntry();
    expect(isShown(scrim)).toBe(false);
    expect(page.hasAttribute("inert")).toBe(false);
    expect(stop).toHaveBeenCalledTimes(1);
    expect(isShown(document.querySelector(".pk-whiteboard-entry"))).toBe(false);
  });

  it("saves, lists, loads, renames, and deletes whiteboard archives via the archive panel", async () => {
    history.replaceState(null, "", `?session=${THINKING_KEY}`);
    const savedArchives: Array<{
      id: string;
      title: string;
      sourceKey: string;
      createdAt: number;
      updatedAt: number;
      counts: { note: number; box: number; ink: number; link: number; total: number };
      items: Array<Record<string, unknown>>;
    }> = [];
    const currentItems = [
      {
        id: "n00001",
        kind: "note",
        x: 20,
        y: 30,
        w: 160,
        h: 120,
        text: "方案A",
        color: "sun",
        rev: 1,
        by: "user",
      },
    ];
    const request = vi.fn(async (method: string, params?: unknown) => {
      const p = (params ?? {}) as Record<string, unknown>;
      if (method === "pinkie.whiteboard.get") {
        return { ok: true, rev: 1, items: currentItems };
      }
      if (method === "pinkie.whiteboard.archive.list") {
        return { ok: true, archives: savedArchives.map(({ items: _items, ...meta }) => meta) };
      }
      if (method === "pinkie.whiteboard.archive.save") {
        const entry = {
          id: "wb_arc001",
          title: String(p.title || "方案A"),
          sourceKey: String(p.key || ""),
          createdAt: 1798805000000,
          updatedAt: 1798805000000,
          counts: { note: 1, box: 0, ink: 0, link: 0, total: 1 },
          items: currentItems,
        };
        savedArchives.unshift(entry);
        return { ok: true, archive: entry };
      }
      if (method === "pinkie.whiteboard.archive.load") {
        const entry = savedArchives.find((a) => a.id === p.id)!;
        return {
          ok: true,
          rev: 5,
          items: entry.items.map((item) => Object.assign({}, item, { rev: 5 })),
          archive: entry,
          backupCreated: true,
        };
      }
      if (method === "pinkie.whiteboard.archive.delete") {
        const idx = savedArchives.findIndex((a) => a.id === p.id);
        if (idx >= 0) {
          savedArchives.splice(idx, 1);
        }
        return { ok: true, deleted: true, id: p.id };
      }
      return { ok: true };
    });

    install({ request });
    await api().open();

    const archiveBtn = document.querySelector<HTMLButtonElement>('[data-action="archives"]')!;
    const panel = document.querySelector<HTMLElement>(".pk-whiteboard__archives")!;
    expect(panel.hidden).toBe(true);
    archiveBtn.click();
    await Promise.resolve();
    expect(panel.hidden).toBe(false);

    const input = panel.querySelector<HTMLInputElement>(".pk-whiteboard__archives-input")!;
    input.value = "初版脑图";
    panel.querySelector<HTMLButtonElement>(".pk-whiteboard__archives-save")!.click();
    await vi.waitFor(() =>
      expect(panel.querySelectorAll(".pk-whiteboard__archive-item")).toHaveLength(1),
    );
    expect(panel.textContent).toContain("初版脑图");
    expect(panel.textContent).toContain("1 便签");

    // Clicking Load replaces board and closes archive drawer
    const loadBtn = panel.querySelector<HTMLButtonElement>(
      ".pk-whiteboard__archive-btn.is-primary",
    )!;
    loadBtn.click();
    await vi.waitFor(() => expect(panel.hidden).toBe(true));
    expect(document.querySelector(".pk-whiteboard__status")?.textContent).toContain(
      "已载入存档「初版脑图」",
    );

    // Reopen and 2-step delete
    archiveBtn.click();
    await vi.waitFor(() =>
      expect(panel.querySelectorAll(".pk-whiteboard__archive-item")).toHaveLength(1),
    );
    const deleteButtons = [
      ...panel.querySelectorAll<HTMLButtonElement>(".pk-whiteboard__archive-btn"),
    ];
    const delBtn = deleteButtons.find((b) => b.textContent === "删除")!;
    delBtn.click();
    const confirmBtn = [
      ...panel.querySelectorAll<HTMLButtonElement>(".pk-whiteboard__archive-btn"),
    ].find((b) => b.textContent === "确认删")!;
    expect(confirmBtn).toBeDefined();
    confirmBtn.click();
    await vi.waitFor(() =>
      expect(panel.querySelectorAll(".pk-whiteboard__archive-item")).toHaveLength(0),
    );
  });

  it("renders Markdown notes with keyword highlights and imports .md files onto the board", async () => {
    history.replaceState(null, "", `?session=${THINKING_KEY}`);
    const request = vi.fn(async (method: string, params?: unknown) => {
      const p = (params ?? {}) as Record<string, unknown>;
      if (method === "pinkie.whiteboard.get") {
        return {
          ok: true,
          rev: 1,
          items: [
            {
              id: "nmd001",
              kind: "note",
              x: 40,
              y: 40,
              w: 480,
              h: 320,
              text: "# T6 汇报讲稿\n\n**P1 · 开场**：先查 `A3` 针脚与 ==盲区==。",
              color: "paper",
              rev: 1,
              by: "user",
            },
          ],
        };
      }
      if (method === "pinkie.whiteboard.apply") {
        const ops = (p.ops ?? []) as Array<{ item?: Record<string, unknown> }>;
        return {
          ok: true,
          rev: 2,
          applied: ops
            .map((op) => op.item)
            .filter(Boolean)
            .map((item) => Object.assign({}, item, { rev: 2, by: "user" })),
          conflicts: [],
        };
      }
      return { ok: true };
    });

    install({ request });
    await api().open();

    const noteEl = document.querySelector<SVGGElement>('[data-id="nmd001"]')!;
    expect(noteEl.getAttribute("data-markdown")).toBe("true");
    expect(noteEl.querySelectorAll(".pk-wb-md-bold").length).toBeGreaterThanOrEqual(1);
    expect(noteEl.querySelectorAll(".pk-wb-md-code").length).toBeGreaterThanOrEqual(1);
    expect(noteEl.querySelectorAll(".pk-wb-md-mark").length).toBeGreaterThanOrEqual(1);

    const kwInput = document.querySelector<HTMLInputElement>(".pk-whiteboard__find-input")!;
    kwInput.value = "A3";
    kwInput.dispatchEvent(new Event("input", { bubbles: true }));
    expect(document.querySelectorAll(".pk-wb-md-match")).toHaveLength(1);
    expect(document.querySelector(".pk-whiteboard__find-count")?.textContent).toBe("1 处");

    // Importing a .md file adds a formatted paper card
    const mdFile = new File(["# 备赛笔记\n\n**核心结论**：一束一码。"], "备赛笔记.md", {
      type: "text/markdown",
    });
    const fileInput = document.querySelector<HTMLInputElement>(".pk-whiteboard__md-file")!;
    Object.defineProperty(fileInput, "files", { value: [mdFile], configurable: true });
    fileInput.dispatchEvent(new Event("change", { bubbles: true }));
    await vi.waitFor(() =>
      expect(document.querySelectorAll('[data-kind="note"][data-markdown="true"]')).toHaveLength(2),
    );
  });

  it("supports undo/redo, duplicate, arrow-key nudging, and smooth pan without rebuilding SVG items", async () => {
    history.replaceState(null, "", `?session=${THINKING_KEY}`);
    const request = vi.fn(async (method: string, params?: unknown) => {
      const p = (params ?? {}) as Record<string, unknown>;
      if (method === "pinkie.whiteboard.get") {
        return {
          ok: true,
          rev: 1,
          items: [
            {
              id: "n00100",
              kind: "note",
              x: 100,
              y: 100,
              w: 160,
              h: 120,
              text: "原始便签",
              color: "sun",
              rev: 1,
              by: "user",
            },
          ],
        };
      }
      if (method === "pinkie.whiteboard.apply") {
        const ops = (p.ops ?? []) as Array<{
          op: string;
          id?: string;
          item?: Record<string, unknown>;
        }>;
        return {
          ok: true,
          rev: 2,
          applied: ops.map((op) =>
            op.op === "del"
              ? { id: op.id, kind: "note", rev: 2, by: "user", deleted: true }
              : Object.assign({}, op.item, { rev: 2, by: "user" }),
          ),
          conflicts: [],
        };
      }
      return { ok: true };
    });

    install({ request });
    await api().open();

    const dialog = document.querySelector<HTMLElement>(".pk-whiteboard")!;
    const svg = document.querySelector<SVGSVGElement>(".pk-whiteboard__svg")!;
    const originalNoteNode = svg.querySelector('[data-id="n00100"]')!;

    // Trackpad wheel pan must update world transform WITHOUT tearing down existing SVG item nodes
    svg.dispatchEvent(
      new WheelEvent("wheel", { deltaX: 30, deltaY: 20, bubbles: true, cancelable: true }),
    );
    expect(svg.querySelector('[data-id="n00100"]')).toBe(originalNoteNode);

    // Select note, nudge right with ArrowRight, duplicate with Cmd+D, then Undo twice
    originalNoteNode.dispatchEvent(new PointerEvent("pointerdown", { button: 0, bubbles: true }));
    originalNoteNode.dispatchEvent(new PointerEvent("pointerup", { button: 0, bubbles: true }));
    dialog.dispatchEvent(
      new KeyboardEvent("keydown", { key: "ArrowRight", shiftKey: true, bubbles: true }),
    );
    expect(svg.querySelector('[data-id="n00100"] rect')?.getAttribute("x")).toBe("120");

    dialog.dispatchEvent(new KeyboardEvent("keydown", { key: "d", metaKey: true, bubbles: true }));
    expect(svg.querySelectorAll('[data-kind="note"]')).toHaveLength(2);

    dialog.dispatchEvent(new KeyboardEvent("keydown", { key: "z", metaKey: true, bubbles: true }));
    expect(svg.querySelectorAll('[data-kind="note"]')).toHaveLength(1);

    dialog.dispatchEvent(new KeyboardEvent("keydown", { key: "z", metaKey: true, bubbles: true }));
    expect(svg.querySelector('[data-id="n00100"] rect')?.getAttribute("x")).toBe("100");

    // Redo restores the nudge
    dialog.dispatchEvent(
      new KeyboardEvent("keydown", { key: "z", metaKey: true, shiftKey: true, bubbles: true }),
    );
    expect(svg.querySelector('[data-id="n00100"] rect')?.getAttribute("x")).toBe("120");
  });

  it("creates, switches, renames, and deletes whiteboard draft tabs while preserving primary board", async () => {
    history.replaceState(null, "", `?session=${THINKING_KEY}`);
    const pageList: Array<{ id: string; key: string; title: string; primary: boolean }> = [
      { id: "main", key: THINKING_KEY, title: "主白板", primary: true },
    ];
    const boards = new Map<string, Array<Record<string, unknown>>>([
      [
        THINKING_KEY,
        [
          {
            id: "n_main1",
            kind: "note",
            x: 20,
            y: 20,
            w: 160,
            h: 120,
            text: "主白板便签",
            color: "sun",
            rev: 1,
            by: "user",
          },
        ],
      ],
    ]);
    const request = vi.fn(async (method: string, params?: unknown) => {
      const p = (params ?? {}) as Record<string, unknown>;
      if (method === "pinkie.whiteboard.get") {
        return { ok: true, rev: 1, items: boards.get(String(p.key)) ?? [], pages: [...pageList] };
      }
      if (method === "pinkie.whiteboard.pages.list") {
        return { ok: true, pages: [...pageList] };
      }
      if (method === "pinkie.whiteboard.pages.create") {
        const page = {
          id: "p_draft01",
          key: `${THINKING_KEY}:wb:p_draft01`,
          title: "草稿 1",
          primary: false,
        };
        pageList.push(page);
        boards.set(page.key, []);
        return { ok: true, page, pages: [...pageList] };
      }
      if (method === "pinkie.whiteboard.pages.delete") {
        const idx = pageList.findIndex((x) => x.id === p.id);
        if (idx >= 0) {
          pageList.splice(idx, 1);
        }
        return { ok: true, deleted: true, id: p.id, pages: [...pageList] };
      }
      return { ok: true };
    });

    install({ request });
    await api().open();
    await vi.waitFor(() =>
      expect(document.querySelectorAll(".pk-whiteboard__tab")).toHaveLength(1),
    );
    expect(document.querySelectorAll('[data-kind="note"]')).toHaveLength(1);

    // Click "+ 草稿页" to create and switch to an empty draft tab
    document.querySelector<HTMLButtonElement>(".pk-whiteboard__tab-add")!.click();
    await vi.waitFor(() =>
      expect(document.querySelectorAll(".pk-whiteboard__tab")).toHaveLength(2),
    );
    await vi.waitFor(() => expect(document.querySelectorAll('[data-kind="note"]')).toHaveLength(0));
    expect(document.querySelector(".pk-whiteboard__tab.is-active")?.textContent).toContain(
      "草稿 1",
    );

    // Delete draft tab returns to 主白板 with original note intact
    const closeBtn = document.querySelector<HTMLButtonElement>(".pk-whiteboard__tab-close")!;
    closeBtn.click();
    document.querySelector<HTMLButtonElement>(".pk-whiteboard__tab-close.is-confirm")!.click();
    await vi.waitFor(() =>
      expect(document.querySelectorAll(".pk-whiteboard__tab")).toHaveLength(1),
    );
    await vi.waitFor(() => expect(document.querySelectorAll('[data-kind="note"]')).toHaveLength(1));
  });

  it("ships an imported whiteboard stylesheet without !important or :host-context", () => {
    const css = readFileSync(
      resolve(import.meta.dirname, "../../styles/chat/whiteboard.css"),
      "utf8",
    );
    const root = readFileSync(resolve(import.meta.dirname, "../../styles.css"), "utf8");

    expect(root).toContain('@import "./styles/chat/whiteboard.css";');
    expect(css).toMatch(/\.pk-whiteboard(?![-\w])/);
    expect(css).toMatch(/\.pk-whiteboard-entry(?![-\w])/);
    expect(css).not.toContain("!important");
    expect(css).not.toContain(":host-context");
  });
});
