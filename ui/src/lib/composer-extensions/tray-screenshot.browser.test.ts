import { expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { createComposerTrayController } from "./tray.ts";
import css from "../../styles/composer-extensions.css?inline";

it("never delivers a synthetic screenshot from A to the reused input in B", async () => {
  const descriptor = Object.getOwnPropertyDescriptor(navigator, "mediaDevices");
  const stream = new MediaStream();
  const stop = vi.fn();
  vi.spyOn(stream, "getTracks").mockReturnValue([{ stop } as unknown as MediaStreamTrack]);
  let resolve!: (stream: MediaStream) => void;
  const picker = vi.fn(
    () =>
      new Promise<MediaStream>((done) => {
        resolve = done;
      }),
  );
  Object.defineProperty(navigator, "mediaDevices", {
    configurable: true,
    value: { getDisplayMedia: picker },
  });
  // No real display picker or screen pixels: all video/frame inputs are synthetic.
  vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue(undefined);
  vi.spyOn(HTMLMediaElement.prototype, "readyState", "get").mockReturnValue(2);
  vi.spyOn(HTMLVideoElement.prototype, "videoWidth", "get").mockReturnValue(640);
  vi.spyOn(HTMLVideoElement.prototype, "videoHeight", "get").mockReturnValue(480);
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
    drawImage: vi.fn(),
  } as unknown as CanvasRenderingContext2D);
  vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation((callback) => {
    callback(new Blob(["fixture"], { type: "image/png" }));
  });
  const pane = Object.assign(document.createElement("openclaw-chat-pane"), {
    state: { sessionKey: "agent:main:a" },
  });
  pane.innerHTML = `<div class="agent-chat__composer-shell">
    <div class="agent-chat__input"><div class="agent-chat__composer-actions"></div>
      <div class="agent-chat__attach-menu-popover"><button class="agent-chat__attach-menu-option">Photo</button></div>
    </div><input type="file" class="agent-chat__photo-input">
  </div>`;
  document.body.append(pane);
  const input = pane.querySelector<HTMLInputElement>(".agent-chat__photo-input")!;
  const changed = vi.fn();
  const notice = vi.fn();
  input.addEventListener("change", changed);
  const tray = createComposerTrayController({ notice });
  try {
    tray.mount();
    const capture = () => {
      pane.querySelector<HTMLButtonElement>(".pinkie-tray-btn")!.click();
      document
        .querySelector<HTMLButtonElement>(
          '.pinkie-tray__row[data-key="attach-shot"] .pinkie-tray__item',
        )!
        .click();
    };
    capture();
    pane.state.sessionKey = "agent:main:b";
    resolve(stream);
    await vi.waitFor(() => expect(stop).toHaveBeenCalledTimes(1));
    expect(changed).not.toHaveBeenCalled();
    expect(input.files?.length).toBe(0);
    expect(notice).not.toHaveBeenCalled();

    // Positive control: the same real native file input accepts a synthetic PNG in B.
    capture();
    resolve(stream);
    await vi.waitFor(() => expect(changed).toHaveBeenCalledTimes(1));
    expect(input.files?.length).toBe(1);
    expect(input.files?.[0].type).toBe("image/png");
    expect(stop).toHaveBeenCalledTimes(2);
    expect(picker).toHaveBeenCalledTimes(2);
  } finally {
    tray.dispose();
    pane.remove();
    vi.restoreAllMocks();
    if (descriptor) {
      Object.defineProperty(navigator, "mediaDevices", descriptor);
    } else {
      Reflect.deleteProperty(navigator, "mediaDevices");
    }
  }
});

it.each([
  [390, false, false],
  [820, true, true],
] as const)(
  "opens and captures in the native tray at %dpx (night=%s, PNG fallback=%s)",
  async (width, night, fallback) => {
    await page.viewport(width, 540);
    const descriptor = Object.getOwnPropertyDescriptor(navigator, "mediaDevices");
    const root = document.documentElement;
    const oldNight = root.hasAttribute("data-pinkie-night");
    root.toggleAttribute("data-pinkie-night", night);
    const style = document.createElement("style");
    style.textContent = css;
    document.head.append(style);
    const pane = document.createElement("section");
    pane.innerHTML = `<div class="agent-chat__composer-shell">
    <div class="agent-chat__input"><div class="agent-chat__composer-actions"></div>
      <details class="agent-chat__attach-menu"><summary>+</summary><div class="agent-chat__attach-menu-popover">
        <button class="agent-chat__attach-menu-option">Take photo</button>
        <button class="agent-chat__attach-menu-option">Photo</button>
        <button class="agent-chat__attach-menu-option">File</button>
      </div></details>
    </div><input type="file" class="agent-chat__photo-input">
  </div>`;
    document.body.append(pane);
    const input = pane.querySelector<HTMLInputElement>(".agent-chat__photo-input")!;
    const changed = vi.fn();
    const notice = vi.fn();
    input.addEventListener("change", changed);
    const canvas = document.createElement("canvas");
    canvas.width = 32;
    canvas.height = 18;
    const ctx = canvas.getContext("2d")!;
    ctx.fillStyle = "#456a9a";
    ctx.fillRect(0, 0, 32, 18);
    const stream = canvas.captureStream(10);
    const track = stream.getVideoTracks()[0];
    const stop = vi.spyOn(track, "stop");
    const tick = () => {
      if (track.readyState === "live") {
        ctx.fillRect(0, 0, 1, 1);
        requestAnimationFrame(tick);
      }
    };
    tick();
    const picker = vi
      .fn<() => Promise<MediaStream>>()
      .mockResolvedValueOnce(stream)
      .mockRejectedValueOnce(new DOMException("Cancelled synthetic picker", "AbortError"));
    Object.defineProperty(navigator, "mediaDevices", {
      configurable: true,
      value: { getDisplayMedia: picker },
    });
    if (fallback) {
      vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation((callback) =>
        callback(null),
      );
    }
    const tray = createComposerTrayController({ notice });
    try {
      tray.mount();
      const trigger = page.elementLocator(
        pane.querySelector<HTMLButtonElement>(".pinkie-tray-btn")!,
      );
      await trigger.click();
      const tiles = document.querySelectorAll(".pinkie-tray__tiles .pinkie-tray__row");
      expect(tiles).toHaveLength(4);
      const shot = page.getByRole("menuitem", { name: "截图", exact: true });
      await shot.click();
      await vi.waitFor(() => expect(changed).toHaveBeenCalledTimes(1));
      expect(picker).toHaveBeenCalledWith({ video: true, audio: false });
      expect(stop).toHaveBeenCalledTimes(1);
      expect(track.readyState).toBe("ended");
      expect(input.files).toHaveLength(1);
      expect(input.files?.[0].type).toBe("image/png");
      expect(input.files?.[0].size).toBeGreaterThan(100);
      expect(document.querySelector(".pinkie-tray")).toBeNull();
      await trigger.click();
      await userEvent.keyboard("{ArrowDown}{ArrowDown}{ArrowDown}{ArrowDown}{Enter}");
      await vi.waitFor(() => expect(picker).toHaveBeenCalledTimes(2));
      expect(changed).toHaveBeenCalledTimes(1);
      expect(notice).not.toHaveBeenCalled();
    } finally {
      tray.dispose();
      track.stop();
      pane.remove();
      style.remove();
      root.toggleAttribute("data-pinkie-night", oldNight);
      vi.restoreAllMocks();
      if (descriptor) {
        Object.defineProperty(navigator, "mediaDevices", descriptor);
      } else {
        Reflect.deleteProperty(navigator, "mediaDevices");
      }
    }
  },
);
