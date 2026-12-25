// K6: the composer tray's 「截图」 tile, migrated from super-pinkie's
// ui/injections/laolao-composer-shot.js into the tray controller itself.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  SCREENSHOT_ROW_KEY,
  buildScreenshotRow,
  createComposerTrayController,
  findPhotoInput,
  type TrayController,
} from "./tray.ts";

const MAC_DENIED =
  "没截到图：如果没弹出选择框，请到「系统设置 → 隐私与安全性 → 屏幕录制」里允许，然后再试；也可以用系统截图后粘贴进来";
const BROWSER_DENIED = "没截到图：浏览器没允许共享屏幕，可以再试一次，或者用系统截图后粘贴进来";
const GENERIC = "没截到图：没抓到画面，可以再试一次，或者用系统截图后粘贴进来";

function mountComposer({ attachOptions = true, photoDisabled = false } = {}) {
  document.body.innerHTML = `
    <div class="agent-chat__composer-shell">
      <div class="agent-chat__input">
        <div class="agent-chat__composer-actions"></div>
        ${
          attachOptions
            ? `<div class="agent-chat__attach-menu-popover">
                 <button class="agent-chat__attach-menu-option">Take photo</button>
                 <button class="agent-chat__attach-menu-option">Photo</button>
                 <button class="agent-chat__attach-menu-option">File</button>
               </div>`
            : ""
        }
      </div>
      <input type="file" class="agent-chat__photo-input" ${photoDisabled ? "disabled" : ""} />
    </div>`;
  return document.querySelector<HTMLInputElement>(".agent-chat__photo-input")!;
}

const trayButton = () => document.querySelector<HTMLButtonElement>(".pinkie-tray-btn")!;
const menu = () => document.querySelector<HTMLElement>(".pinkie-tray");
const shotRow = () =>
  document.querySelector<HTMLElement>(`.pinkie-tray__row[data-key="${SCREENSHOT_ROW_KEY}"]`);
const flush = () =>
  new Promise<void>((resolve) => {
    setTimeout(resolve, 0);
  });

function stubDisplayMedia(impl: () => Promise<unknown>) {
  const getDisplayMedia = vi.fn(impl);
  Object.defineProperty(navigator, "mediaDevices", {
    configurable: true,
    value: { getDisplayMedia },
  });
  return getDisplayMedia;
}

function fakeStream() {
  const track = { stop: vi.fn() };
  return { stream: { getTracks: () => [track] }, track };
}

let controller: TrayController | null = null;
let notice: ReturnType<typeof vi.fn<(message: string) => void>>;

function startTray(isMac = false) {
  controller = createComposerTrayController({ notice, isMac: () => isMac });
  return controller;
}

beforeEach(() => {
  notice = vi.fn<(message: string) => void>();
});

afterEach(() => {
  controller?.dispose();
  controller = null;
  document.body.innerHTML = "";
  Reflect.deleteProperty(navigator, "mediaDevices");
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("tray 「截图」 tile", () => {
  it("appends the tile as the last cell of the 添加 group, styled like the tray's own rows", () => {
    stubDisplayMedia(() => Promise.reject(new DOMException("x", "AbortError")));
    mountComposer();
    startTray();
    trayButton().click();

    const tiles = menu()!.querySelector(".pinkie-tray__tiles")!;
    const row = shotRow()!;
    expect(row).not.toBeNull();
    expect(tiles.lastElementChild).toBe(row);
    expect(tiles.children).toHaveLength(4);
    expect(row.className).toBe("pinkie-tray__row");
    const item = row.querySelector(".pinkie-tray__item")!;
    expect(item.getAttribute("role")).toBe("menuitem");
    expect(row.querySelector(".pinkie-tray__name")!.textContent).toBe("截图");
    expect(row.querySelector(".pinkie-tray__hint")).toBeNull();
    const svg = row.querySelector(".pinkie-tray__icon svg")!;
    expect(svg.getAttribute("class")).toBe("pinkie-ic");
    expect(svg.getAttribute("aria-hidden")).toBe("true");
    expect(svg.querySelector("rect")!.getAttribute("class")).toBe("pk-a");
  });

  it("is reachable with the arrow keys like every other tray item", () => {
    stubDisplayMedia(() => Promise.reject(new DOMException("x", "AbortError")));
    mountComposer();
    startTray();
    trayButton().click();
    const items = [...menu()!.querySelectorAll<HTMLElement>(".pinkie-tray__item")];
    items.at(-2)!.focus();
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
    expect(document.activeElement).toBe(shotRow()!.querySelector(".pinkie-tray__item"));
  });

  it("does not appear when the environment has no getDisplayMedia", () => {
    mountComposer();
    startTray();
    trayButton().click();
    expect(menu()!.querySelector(".pinkie-tray__tiles")).not.toBeNull();
    expect(shotRow()).toBeNull();
  });

  it("does not appear while the photo input is disabled, and comes back once it is enabled", () => {
    stubDisplayMedia(() => Promise.reject(new DOMException("x", "AbortError")));
    const photo = mountComposer({ photoDisabled: true });
    startTray();
    trayButton().click();
    expect(shotRow()).toBeNull();

    photo.disabled = false;
    trayButton().click(); // close
    trayButton().click(); // reopen
    expect(shotRow()).not.toBeNull();
  });

  it("does not appear when there is no 添加 group to append to", () => {
    stubDisplayMedia(() => Promise.reject(new DOMException("x", "AbortError")));
    mountComposer({ attachOptions: false });
    startTray();
    trayButton().click();
    expect(shotRow()).toBeNull();
  });

  it("closes the menu first, then opens the browser's screen picker for video only", async () => {
    const getDisplayMedia = stubDisplayMedia(() =>
      Promise.reject(new DOMException("x", "AbortError")),
    );
    mountComposer();
    startTray();
    trayButton().click();
    shotRow()!.querySelector<HTMLButtonElement>(".pinkie-tray__item")!.click();

    expect(menu()).toBeNull();
    expect(trayButton().getAttribute("aria-expanded")).toBe("false");
    expect(getDisplayMedia).toHaveBeenCalledTimes(1);
    expect(getDisplayMedia).toHaveBeenCalledWith({ video: true, audio: false });
    await flush();
    expect(notice).not.toHaveBeenCalled(); // a closed picker stays silent
  });

  it.each([
    ["NotAllowedError on Mac points at Screen Recording", "NotAllowedError", true, MAC_DENIED],
    ["NotAllowedError elsewhere names the browser", "NotAllowedError", false, BROWSER_DENIED],
    ["any other failure says no frame was captured", "NotReadableError", false, GENERIC],
  ])("%s", async (_label, errorName, isMac, expected) => {
    stubDisplayMedia(() => Promise.reject(new DOMException("x", errorName)));
    mountComposer();
    startTray(isMac);
    trayButton().click();
    shotRow()!.querySelector<HTMLButtonElement>(".pinkie-tray__item")!.click();
    await vi.waitFor(() => expect(notice).toHaveBeenCalledTimes(1));
    expect(notice).toHaveBeenCalledWith(expected);
  });

  it("defaults its notices to the shared laolao:toast event", async () => {
    stubDisplayMedia(() => Promise.reject(new DOMException("x", "NotReadableError")));
    mountComposer();
    controller = createComposerTrayController({ isMac: () => false });
    const toasts: unknown[] = [];
    const onToast = (event: Event) => toasts.push((event as CustomEvent).detail);
    window.addEventListener("laolao:toast", onToast);
    try {
      trayButton().click();
      shotRow()!.querySelector<HTMLButtonElement>(".pinkie-tray__item")!.click();
      await vi.waitFor(() => expect(toasts).toEqual([{ message: GENERIC }]));
    } finally {
      window.removeEventListener("laolao:toast", onToast);
    }
  });

  describe("capturing a frame", () => {
    function stubFrame(width: number) {
      vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue(undefined);
      vi.spyOn(HTMLMediaElement.prototype, "readyState", "get").mockReturnValue(2);
      vi.spyOn(HTMLVideoElement.prototype, "videoWidth", "get").mockReturnValue(width);
      vi.spyOn(HTMLVideoElement.prototype, "videoHeight", "get").mockReturnValue(width ? 480 : 0);
      vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
        drawImage: vi.fn(),
      } as unknown as CanvasRenderingContext2D);
      vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation((callback) => {
        callback(new Blob(["png"], { type: "image/png" }));
      });
      vi.stubGlobal(
        "DataTransfer",
        class {
          private list: File[] = [];
          items = { add: (file: File) => this.list.push(file) };
          get files() {
            return this.list;
          }
        },
      );
    }

    function captureFiles(photo: HTMLInputElement) {
      let files: File[] = [];
      Object.defineProperty(photo, "files", {
        configurable: true,
        get: () => files,
        set: (value: File[]) => {
          files = value;
        },
      });
      return () => files;
    }

    it("hands one PNG to the native photo input via change, and stops the screen share", async () => {
      const { stream, track } = fakeStream();
      stubDisplayMedia(() => Promise.resolve(stream));
      stubFrame(640);
      const photo = mountComposer();
      const files = captureFiles(photo);
      const changed = vi.fn();
      photo.addEventListener("change", changed);
      startTray();
      trayButton().click();
      shotRow()!.querySelector<HTMLButtonElement>(".pinkie-tray__item")!.click();

      await vi.waitFor(() => expect(changed).toHaveBeenCalledTimes(1));
      const [file] = files();
      expect(files()).toHaveLength(1);
      expect(file.type).toBe("image/png");
      expect(file.name).toMatch(/^截图 \d{4}-\d{2}-\d{2} \d{2}\.\d{2}\.\d{2}\.png$/);
      expect(track.stop).toHaveBeenCalledTimes(1);
      expect(notice).not.toHaveBeenCalled();
    });

    function sessionComposer() {
      const photo = mountComposer();
      const pane = Object.assign(document.createElement("openclaw-chat-pane"), {
        state: { sessionKey: "agent:main:a" },
      });
      pane.append(document.querySelector(".agent-chat__composer-shell")!);
      document.body.append(pane);
      const changed = vi.fn();
      photo.addEventListener("change", changed);
      captureFiles(photo);
      const select = (sessionKey: string) => {
        pane.state.sessionKey = sessionKey;
      };
      const capture = () => {
        trayButton().click();
        shotRow()!.querySelector<HTMLButtonElement>(".pinkie-tray__item")!.click();
      };
      return { pane, changed, select, capture };
    }

    it("drops a capture from A when the same composer now represents B", async () => {
      const { stream, track } = fakeStream();
      let resolve!: (stream: unknown) => void;
      stubDisplayMedia(
        () =>
          new Promise((done) => {
            resolve = done;
          }),
      );
      stubFrame(640);
      const { select, changed, capture } = sessionComposer();
      startTray();
      capture();
      select("agent:main:b");
      resolve(stream);
      await vi.waitFor(() => expect(track.stop).toHaveBeenCalledTimes(1));
      await flush();
      expect(changed).not.toHaveBeenCalled();
      expect(notice).not.toHaveBeenCalled();
    });

    it("stops sharing immediately after drawing the frame, even while PNG encoding waits", async () => {
      const { stream, track } = fakeStream();
      stubDisplayMedia(() => Promise.resolve(stream));
      stubFrame(640);
      let png!: BlobCallback;
      vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation((callback) => {
        png = callback;
      });
      const { changed, capture } = sessionComposer();
      startTray();
      capture();
      await vi.waitFor(() => expect(png).toBeTypeOf("function"));
      expect(track.stop).toHaveBeenCalledTimes(1);
      expect(changed).not.toHaveBeenCalled();
      png(new Blob(["png"], { type: "image/png" }));
      await vi.waitFor(() => expect(changed).toHaveBeenCalledTimes(1));
      expect(track.stop).toHaveBeenCalledTimes(1);
    });

    it("does not attach a blank PNG if the canvas cannot draw the selected frame", async () => {
      const { stream, track } = fakeStream();
      stubDisplayMedia(() => Promise.resolve(stream));
      stubFrame(640);
      vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
      const { changed, capture } = sessionComposer();
      startTray();
      capture();
      await vi.waitFor(() => expect(track.stop).toHaveBeenCalledTimes(1));
      expect(changed).not.toHaveBeenCalled();
      expect(notice).toHaveBeenCalledWith(GENERIC);
    });

    it("checks ownership again after the PNG callback, not just the screen picker", async () => {
      const { stream, track } = fakeStream();
      stubDisplayMedia(() => Promise.resolve(stream));
      stubFrame(640);
      let png!: BlobCallback;
      vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation((callback) => {
        png = callback;
      });
      const { select, changed, capture } = sessionComposer();
      startTray();
      capture();
      await vi.waitFor(() => expect(png).toBeTypeOf("function"));
      select("agent:main:b");
      png(new Blob(["png"], { type: "image/png" }));
      await vi.waitFor(() => expect(track.stop).toHaveBeenCalledTimes(1));
      await flush();
      expect(changed).not.toHaveBeenCalled();
      expect(notice).not.toHaveBeenCalled();
    });

    it("allows a capture returning to its original A and concurrent B captures stay isolated", async () => {
      const first = fakeStream();
      const second = fakeStream();
      const pending: Array<(stream: unknown) => void> = [];
      stubDisplayMedia(
        () =>
          new Promise((done) => {
            pending.push(done);
          }),
      );
      stubFrame(640);
      const { select, changed, capture } = sessionComposer();
      startTray();
      capture();
      select("agent:main:b");
      capture();
      select("agent:main:a");
      pending[1](second.stream);
      await vi.waitFor(() => expect(second.track.stop).toHaveBeenCalledTimes(1));
      await flush();
      expect(changed).not.toHaveBeenCalled();
      pending[0](first.stream);
      await vi.waitFor(() => expect(changed).toHaveBeenCalledTimes(1));
      expect(first.track.stop).toHaveBeenCalledTimes(1);
      expect(notice).not.toHaveBeenCalled();
    });

    it("ignores a late capture from a disposed tray even when the composer stays connected", async () => {
      const { stream, track } = fakeStream();
      let resolve!: (stream: unknown) => void;
      stubDisplayMedia(
        () =>
          new Promise((done) => {
            resolve = done;
          }),
      );
      stubFrame(640);
      const { changed, capture } = sessionComposer();
      const tray = startTray();
      capture();
      tray.dispose();
      resolve(stream);
      await vi.waitFor(() => expect(track.stop).toHaveBeenCalledTimes(1));
      await flush();
      expect(changed).not.toHaveBeenCalled();
      expect(notice).not.toHaveBeenCalled();
    });

    it("records the initiating session at selection, not on opening the toolbar", async () => {
      const { stream, track } = fakeStream();
      stubDisplayMedia(() => Promise.resolve(stream));
      stubFrame(640);
      const { select, changed } = sessionComposer();
      startTray();
      trayButton().click();
      select("agent:main:b");
      shotRow()!.querySelector<HTMLButtonElement>(".pinkie-tray__item")!.click();
      await vi.waitFor(() => expect(changed).toHaveBeenCalledTimes(1));
      expect(track.stop).toHaveBeenCalledTimes(1);
    });

    it("treats a stream with no picture as not captured and still stops the share", async () => {
      const { stream, track } = fakeStream();
      stubDisplayMedia(() => Promise.resolve(stream));
      stubFrame(0);
      const photo = mountComposer();
      const changed = vi.fn();
      photo.addEventListener("change", changed);
      startTray();
      trayButton().click();
      shotRow()!.querySelector<HTMLButtonElement>(".pinkie-tray__item")!.click();

      await vi.waitFor(() => expect(notice).toHaveBeenCalledWith(GENERIC));
      expect(changed).not.toHaveBeenCalled();
      expect(track.stop).toHaveBeenCalledTimes(1);
    });
  });
});

describe("tray screenshot helpers", () => {
  afterEach(() => {
    document.body.innerHTML = "";
  });

  it("findPhotoInput resolves the photo input from the same composer shell only", () => {
    const photo = mountComposer();
    const input = document.querySelector(".agent-chat__input")!;
    expect(findPhotoInput(input)).toBe(photo);
    expect(findPhotoInput(document.createElement("div"))).toBeNull();
    expect(findPhotoInput(null)).toBeNull();
  });

  it("buildScreenshotRow carries the original injection's row key", () => {
    const onSelect = vi.fn();
    const row = buildScreenshotRow(document, onSelect);
    expect(row.dataset.key).toBe("attach-shot");
    row.querySelector<HTMLButtonElement>(".pinkie-tray__item")!.click();
    expect(onSelect).toHaveBeenCalledTimes(1);
  });
});
