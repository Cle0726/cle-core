import { expect, it, vi } from "vitest";
import { createComposerTrayController } from "./tray.ts";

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
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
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
