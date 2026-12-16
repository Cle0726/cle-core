import { describe, expect, it, onTestFinished, vi } from "vitest";
import { createPracticeMode } from "./practice.ts";

function setup(duration = 120.5, start = 35.25) {
  const events = new EventTarget();
  const writes: number[] = [];
  let seconds = start;
  const audio = {
    paused: true,
    preload: "",
    duration,
    get currentTime() {
      return seconds;
    },
    set currentTime(value: number) {
      writes.push(value);
      seconds = value;
    },
    play: vi.fn<() => Promise<void>>(),
    pause: vi.fn<() => void>(),
    addEventListener: (type: string, handler: () => void) => events.addEventListener(type, handler),
  };
  const bar = createPracticeMode({ document }).recordBar(audio);
  document.body.append(bar);
  let expectedPlayCalls = 0;
  const rejectPlay = () => {
    expectedPlayCalls = 1;
    audio.play.mockRejectedValueOnce(new Error("synthetic playback failure"));
    bar.querySelector("button")!.click();
  };
  onTestFinished(() => {
    bar.remove();
    expect(audio.play).toHaveBeenCalledTimes(expectedPlayCalls);
    expect(audio.pause).not.toHaveBeenCalled();
  });
  const track = bar.querySelector<HTMLElement>('[role="slider"]')!;
  const time = bar.querySelector(".pke-record__time")!;
  const fill = bar.querySelector<HTMLElement>(".pke-record__fill")!;
  const notify = (type: string, at = seconds) => {
    seconds = at;
    events.dispatchEvent(new Event(type));
  };
  const key = (name: string, modifiers: KeyboardEventInit = {}) => {
    const event = new KeyboardEvent("keydown", {
      key: name,
      bubbles: true,
      cancelable: true,
      ...modifiers,
    });
    track.dispatchEvent(event);
    return event.defaultPrevented;
  };
  const point = (x: number, type = "pointerdown", buttons = 1) => {
    track.getBoundingClientRect = () => new DOMRect(10, 0, 100, 8);
    track.dispatchEvent(new MouseEvent(type, { clientX: x, buttons }));
  };
  return { audio, bar, track, time, fill, writes, notify, key, point, rejectPlay };
}

describe("practice recording progress", () => {
  it("exposes the initial fractional second range and the visible clock before any event", () => {
    const { bar, track, time, fill, writes } = setup();
    expect(track.tabIndex).toBe(0);
    expect(track.getAttribute("aria-label")).toBe("录音进度");
    expect(track.getAttribute("aria-disabled")).toBe("false");
    expect(track.getAttribute("aria-valuemin")).toBe("0");
    expect(track.getAttribute("aria-valuemax")).toBe("120.5");
    expect(track.getAttribute("aria-valuenow")).toBe("35.25");
    expect(track.getAttribute("aria-valuetext")).toBe("00:35 / 02:00");
    expect(time.textContent).toBe(track.getAttribute("aria-valuetext"));
    expect(fill.style.transform).toBe(`scaleX(${35.25 / 120.5})`);
    expect(bar.querySelector("button")?.getAttribute("aria-label")).toBe("播放原录音");
    expect(writes).toEqual([]);
  });

  it("moves by five seconds and supports both endpoints without leaving the focused slider", () => {
    const { track, audio, key, time, writes } = setup();
    track.focus();
    for (const [name, expected] of [
      ["ArrowRight", 40.25],
      ["ArrowDown", 35.25],
      ["ArrowUp", 40.25],
      ["ArrowLeft", 35.25],
      ["Home", 0],
      ["ArrowLeft", 0],
      ["End", 120.5],
      ["ArrowRight", 120.5],
    ] as const) {
      expect(key(name)).toBe(true);
      expect(audio.currentTime).toBe(expected);
      expect(track.getAttribute("aria-valuenow")).toBe(String(expected));
      expect(document.activeElement).toBe(track);
    }
    expect(time.textContent).toBe("02:00 / 02:00");
    expect(writes.every((value) => value >= 0 && value <= 120.5)).toBe(true);
  });

  it("leaves other keyboard actions alone", () => {
    const { key, writes } = setup();
    for (const name of ["Tab", "Escape", " ", "Enter", "a"]) {
      expect(key(name)).toBe(false);
    }
    expect(writes).toEqual([]);
  });

  it("does not hijack modified navigation shortcuts", () => {
    const { key, writes } = setup();
    expect(key("Home", { ctrlKey: true })).toBe(false);
    expect(key("End", { metaKey: true })).toBe(false);
    expect(key("ArrowLeft", { altKey: true })).toBe(false);
    expect(writes).toEqual([]);
  });

  it("does not seek on a previously handled key", () => {
    const { track, key, writes } = setup();
    track.addEventListener("keydown", (event) => event.preventDefault(), {
      capture: true,
      once: true,
    });
    expect(key("ArrowRight")).toBe(true);
    expect(writes).toEqual([]);
  });

  it.each([{ shiftKey: true }, { isComposing: true }])(
    "leaves selection and composition keys to their owner: %j",
    (modifiers) => {
      const { key, writes } = setup();
      expect(key("ArrowRight", modifiers)).toBe(false);
      expect(key("End", modifiers)).toBe(false);
      expect(writes).toEqual([]);
    },
  );

  it("leaves IME processing keys alone outside composition", () => {
    const { key, writes } = setup();
    expect(key("Process", { keyCode: 229 })).toBe(false);
    expect(key("Unidentified", { keyCode: 229 })).toBe(false);
    expect(writes).toEqual([]);
  });

  it("keeps a rejected play message synchronized with the slider", async () => {
    const { time, track, writes, rejectPlay } = setup();
    rejectPlay();
    await Promise.resolve();
    expect(time.textContent).toBe("录音放不了，请检查声音输出");
    expect(track.getAttribute("aria-valuetext")).toBe(time.textContent);
    expect(writes).toEqual([]);
  });

  it("does not replace a newer load error with a late playback rejection", async () => {
    const { time, track, writes, rejectPlay, notify } = setup();
    rejectPlay();
    notify("error");
    await Promise.resolve();
    expect(time.textContent).toBe("录音没加载上（重开这一组会重新取）");
    expect(track.getAttribute("aria-valuetext")).toBe(time.textContent);
    expect(track.getAttribute("aria-disabled")).toBe("true");
    expect(writes).toEqual([]);
  });

  it("preserves the five-second in-range step and existing playback labels", () => {
    const { audio, bar, key, notify, writes } = setup();
    expect(key("ArrowRight")).toBe(true);
    expect(key("ArrowLeft")).toBe(true);
    expect(writes).toEqual([40.25, 35.25]);
    audio.paused = false;
    notify("play");
    expect(bar.querySelector("button")?.getAttribute("aria-label")).toBe("暂停");
    audio.paused = true;
    notify("pause");
    expect(bar.querySelector("button")?.getAttribute("aria-label")).toBe("播放原录音");
  });

  it("clamps the existing five-second shortcut before the media setter", () => {
    const { key, writes } = setup(2.75, 1);
    key("ArrowRight");
    key("ArrowLeft");
    expect(writes).toEqual([2.75, 0]);
  });

  it("seeks straight to the end and back without a pointer", () => {
    const { key, writes } = setup();
    key("End");
    key("Home");
    expect(writes).toEqual([120.5, 0]);
  });

  it.each([Number.NaN, Infinity, 0, -1])("disables seeking at duration %s", (d) => {
    const { audio, track, key, point, notify, writes, time } = setup(d, 0);
    for (const name of ["Home", "End", "ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"]) {
      expect(key(name)).toBe(false);
    }
    point(60);
    point(90, "pointermove");
    expect(writes).toEqual([]);
    expect(track.getAttribute("aria-disabled")).toBe("true");
    expect(track.getAttribute("aria-valuenow")).toBe("0");
    expect(track.getAttribute("aria-valuemax")).toBe("0");
    expect(time.textContent).toBe("00:00 / --:--");
    audio.duration = 12.75;
    notify("loadedmetadata");
    expect(track.getAttribute("aria-disabled")).toBe("false");
    expect(track.getAttribute("aria-valuemax")).toBe("12.75");
    expect(key("End")).toBe(true);
    expect(writes).toEqual([12.75]);
    audio.duration = Number.NaN;
    notify("durationchange");
    expect(track.getAttribute("aria-disabled")).toBe("true");
    expect(key("Home")).toBe(false);
    expect(writes).toEqual([12.75]);
  });

  it("keeps pointer and keyboard values in the same bounds", () => {
    const { point, track, writes } = setup();
    point(-20);
    point(60, "pointermove", 0);
    point(60, "pointermove");
    expect(track.getAttribute("aria-valuenow")).toBe("60.25");
    point(150, "pointermove");
    expect(writes).toEqual([0, 60.25, 120.5]);
  });

  it.each([Number.NaN, Infinity, -Infinity])("handles non-finite time %s", (value) => {
    const { track, time, fill, key, writes } = setup(120, value);
    expect(time.textContent).toBe("--:-- / 02:00");
    expect(track.getAttribute("aria-valuenow")).toBe("0");
    expect(fill.style.transform).toBe("scaleX(0)");
    expect(key("ArrowRight")).toBe(true);
    expect(writes).toEqual([5]);
    expect(track.getAttribute("aria-valuetext")).toBe("00:05 / 02:00");
  });

  it("synchronizes the clock and slider on media events without writing back", () => {
    const { audio, bar, track, time, fill, notify, writes } = setup(60, 90);
    expect(track.getAttribute("aria-valuenow")).toBe("60");
    expect(fill.style.transform).toBe("scaleX(1)");
    audio.duration = 150;
    notify("durationchange");
    expect(track.getAttribute("aria-valuemax")).toBe("150");
    expect(track.getAttribute("aria-valuenow")).toBe("90");
    notify("timeupdate", 4.5);
    expect(track.getAttribute("aria-valuetext")).toBe("00:04 / 02:30");
    expect(time.textContent).toBe(track.getAttribute("aria-valuetext"));
    notify("ended", 150);
    expect(track.getAttribute("aria-valuenow")).toBe("150");
    expect(writes).toEqual([]);
    notify("error");
    expect(time.textContent).toBe("录音没加载上（重开这一组会重新取）");
    expect(bar.dataset.err).toBe("1");
    expect(track.getAttribute("aria-disabled")).toBe("true");
    notify("timeupdate", 0);
    expect(time.textContent).toBe("录音没加载上（重开这一组会重新取）");
    notify("loadedmetadata");
    expect(track.getAttribute("aria-disabled")).toBe("false");
    expect(time.textContent).toBe("00:00 / 02:30");
  });
});
