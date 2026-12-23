import { afterEach, describe, expect, it, vi } from "vitest";
import { installMetreInteraction } from "./metre-interaction-boot.ts";

type BootWindow = NonNullable<Parameters<typeof installMetreInteraction>[0]>;
const win = window as BootWindow;
const marker = "data-pinkie-metre-interaction-native";
let handle: ReturnType<typeof installMetreInteraction>;

afterEach(() => {
  handle?.dispose();
  handle = null;
  delete win.Pinkie;
  document.head
    .querySelectorAll("script[data-fixture-metre-interaction]")
    .forEach((tag) => tag.remove());
  document.body.replaceChildren();
  document.documentElement.removeAttribute("data-pinkie-reduce-motion");
  document.documentElement.removeAttribute(marker);
  document.documentElement.style.backgroundColor = "";
  document.documentElement.style.removeProperty("--metre-band");
  win.localStorage.removeItem("synthetic-metre-width");
  vi.restoreAllMocks();
});

function install() {
  handle = installMetreInteraction(win);
  if (!handle) {
    throw new Error("Expected native Metre interaction to install");
  }
  return handle.api;
}

function legacyScript(type?: string) {
  const tag = document.createElement("script");
  tag.src = "/laolao-metre-interaction.js?fixture";
  tag.dataset.fixtureMetreInteraction = "1";
  if (type !== undefined) {
    tag.type = type;
  }
  document.head.append(tag);
  return tag;
}

function splitterFixture() {
  const api = install();
  const page = document.createElement("section");
  page.id = "pk-metre-board";
  page.className = "is-docked";
  page.style.width = "500px";
  const grip = document.createElement("div");
  page.append(grip);
  document.body.append(page);
  let width = 0;
  const captures = new Set<number>();
  grip.setPointerCapture = (id) => void captures.add(id);
  grip.hasPointerCapture = (id) => captures.has(id);
  grip.releasePointerCapture = (id) => void captures.delete(id);
  const set = vi.fn((value: number) => {
    width = value;
    page.style.width = `${value || 500}px`;
  });
  const splitter = api.splitter(grip, page, {
    key: "synthetic-metre-width",
    min: 320,
    get: () => width,
    set,
  });
  splitter.update(500, 600);
  const key = (name: string, options?: KeyboardEventInit) => {
    const event = new KeyboardEvent("keydown", { key: name, cancelable: true, ...options });
    grip.dispatchEvent(event);
    return event.defaultPrevented;
  };
  const pointer = (type: string, x: number, id = 1) =>
    grip.dispatchEvent(
      new PointerEvent(type, { button: 0, clientX: x, pointerId: id, cancelable: true }),
    );
  return { page, grip, splitter, key, pointer, set, captures };
}

describe("metre interaction boot", () => {
  it.each(["", "text/javascript", "module"])(
    "yields before an executable legacy tag runs (%s)",
    (type) => {
      legacyScript(type);
      expect(installMetreInteraction(win)).toBeNull();
      expect(win.Pinkie?.metreInteraction).toBeUndefined();
      expect(document.documentElement.hasAttribute(marker)).toBe(false);
    },
  );

  it("owns a disabled-tag page once, and only removes its own global", () => {
    legacyScript("application/x-pinkie-legacy");
    const api = install();
    expect(Object.keys(api).toSorted()).toEqual(["illuminate", "pulse", "splitter"]);
    expect(Object.isFrozen(api)).toBe(true);
    expect(win.Pinkie?.metreInteraction).toBe(api);
    expect(installMetreInteraction(win)).toBeNull();
    expect(document.documentElement.hasAttribute(marker)).toBe(true);
    handle?.dispose();
    expect(win.Pinkie?.metreInteraction).toBeUndefined();
    expect(document.documentElement.hasAttribute(marker)).toBe(false);
  });

  it("does not delete a replacement owner during native teardown", () => {
    install();
    const successor = { splitter: vi.fn(), pulse: vi.fn(), illuminate: vi.fn() };
    if (win.Pinkie) {
      win.Pinkie.metreInteraction = successor;
    }
    handle?.dispose();
    expect(win.Pinkie?.metreInteraction).toBe(successor);
    expect(document.documentElement.hasAttribute(marker)).toBe(false);
  });

  it("leaves an existing legacy owner and namespace untouched", () => {
    const owner = { splitter: vi.fn(), pulse: vi.fn(), illuminate: vi.fn() };
    const pinkie = { metreInteraction: owner, anotherModule: true };
    win.Pinkie = pinkie;
    expect(installMetreInteraction(win)).toBeNull();
    expect(win.Pinkie).toBe(pinkie);
    expect(document.documentElement.hasAttribute(marker)).toBe(false);
  });
});

describe("metre splitter", () => {
  it("publishes separator values, supports keyboard clamping, and saves resets", () => {
    const { page, grip, splitter, key, set } = splitterFixture();
    expect(grip.tabIndex).toBe(0);
    expect(grip.getAttribute("aria-controls")).toBe(page.id);
    expect(grip.getAttribute("aria-valuemin")).toBe("320");
    expect(grip.getAttribute("aria-valuemax")).toBe("600");
    expect(grip.getAttribute("aria-valuetext")).toBe("500 像素");
    expect(key("ArrowLeft", { ctrlKey: true })).toBe(false);
    expect(key("ArrowLeft")).toBe(true);
    expect(set).toHaveBeenLastCalledWith(516);
    expect(key("ArrowRight", { shiftKey: true })).toBe(true);
    expect(set).toHaveBeenLastCalledWith(468);
    expect(key("Home")).toBe(true);
    expect(set).toHaveBeenLastCalledWith(320);
    expect(key("End")).toBe(true);
    expect(set).toHaveBeenLastCalledWith(600);
    expect(win.localStorage.getItem("synthetic-metre-width")).toBe("600");
    splitter.update(540, 550);
    expect(grip.getAttribute("aria-valuenow")).toBe("540");
    expect(key("ArrowLeft")).toBe(true);
    expect(set).toHaveBeenLastCalledWith(550);
    expect(key("Enter")).toBe(true);
    expect(win.localStorage.getItem("synthetic-metre-width")).toBeNull();
    expect(set).toHaveBeenLastCalledWith(0);
    page.classList.remove("is-docked");
    expect(key("ArrowRight")).toBe(false);
  });

  it("coalesces pointer moves, rolls back on Escape, and saves only the final committed width", () => {
    const { page, splitter, key, pointer, set, captures } = splitterFixture();
    let pending: FrameRequestCallback | undefined;
    const request = vi.spyOn(win, "requestAnimationFrame").mockImplementation((callback) => {
      pending = callback;
      return 7;
    });
    vi.spyOn(win, "cancelAnimationFrame").mockImplementation(() => {
      pending = undefined;
    });
    pointer("pointerdown", 100);
    pointer("pointermove", 80);
    pointer("pointermove", 65);
    pointer("pointermove", 200, 2);
    expect(page.classList.contains("is-resizing")).toBe(true);
    expect(request).toHaveBeenCalledTimes(1);
    pending?.(0);
    expect(set).toHaveBeenLastCalledWith(535);
    expect(key("Escape")).toBe(true);
    expect(set).toHaveBeenLastCalledWith(0);
    expect(captures.size).toBe(0);
    expect(splitter.cancel()).toBe(false);
    expect(page.classList.contains("is-resizing")).toBe(false);

    pointer("pointerdown", 100);
    pointer("pointerup", 75);
    expect(pending).toBeUndefined();
    expect(set).toHaveBeenLastCalledWith(525);
    expect(win.localStorage.getItem("synthetic-metre-width")).toBe("525");
  });

  it("releases a captured drag and no longer reacts to detached controls after disposal", () => {
    const { page, key, pointer, set, captures } = splitterFixture();
    key("ArrowLeft");
    pointer("pointerdown", 100);
    expect(captures.size).toBe(1);
    handle?.dispose();
    expect(captures.size).toBe(0);
    expect(page.classList.contains("is-resizing")).toBe(false);
    expect(key("ArrowLeft")).toBe(false);
    expect(set).toHaveBeenCalledTimes(1);
  });

  it.each(["pointercancel", "lostpointercapture"])("restores the pre-drag width on %s", (event) => {
    const { page, splitter, key, pointer, set } = splitterFixture();
    key("ArrowLeft");
    let pending: FrameRequestCallback | undefined;
    vi.spyOn(win, "requestAnimationFrame").mockImplementation((callback) => {
      pending = callback;
      return 7;
    });
    pointer("pointerdown", 100);
    pointer("pointermove", 20);
    pending?.(0);
    expect(set).toHaveBeenLastCalledWith(596);
    pointer(event, 20);
    expect(set).toHaveBeenLastCalledWith(516);
    expect(win.localStorage.getItem("synthetic-metre-width")).toBe("516");
    expect(page.classList.contains("is-resizing")).toBe(false);
    expect(splitter.cancel()).toBe(false);
  });
});

it("pulses with the legacy keyframes and cancels the effect on a reduction change", () => {
  const api = install();
  const node = document.createElement("div");
  const cancel = vi.fn();
  node.animate = vi.fn(() => ({ cancel, addEventListener: vi.fn() }) as unknown as Animation);
  api.pulse(node);
  expect(node.animate).toHaveBeenCalledWith(
    [
      { opacity: 0.68, translate: "0 3px" },
      { opacity: 1, translate: "0 0" },
    ],
    { duration: 200, easing: "cubic-bezier(.2,.75,.2,1)" },
  );
  document.documentElement.setAttribute("data-pinkie-reduce-motion", "");
  win.dispatchEvent(new Event("pinkie:motion-change"));
  expect(cancel).toHaveBeenCalledTimes(1);
  api.pulse(node);
  expect(node.animate).toHaveBeenCalledTimes(1);
});

it("lights a synthetic canvas at 30fps without touching transparent cells and stops on cancellation", async () => {
  const api = install();
  const src = document.createElement("canvas");
  const cv = document.createElement("canvas");
  document.body.append(src, cv);
  document.documentElement.style.backgroundColor = "rgb(200, 200, 200)";
  document.documentElement.style.setProperty("--metre-band", "2px");
  const pixel = [100, 50, 0, 255];
  const transparent = [19, 23, 29, 0];
  const drawImage = vi.fn();
  const putImageData = vi.fn<(image: ImageData, x: number, y: number) => void>();
  const getImageData = vi.fn(() => ({
    data: new Uint8ClampedArray([...pixel, ...transparent, ...Array.from({ length: 56 }, () => 0)]),
  }));
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
    clearRect: vi.fn(),
    drawImage,
    getImageData,
    putImageData,
  } as unknown as CanvasRenderingContext2D);
  let time = 0;
  vi.spyOn(win.performance, "now").mockImplementation(() => time);
  const frame = vi.fn(async () => {
    time += 16;
  });
  await api.illuminate({
    src,
    cv,
    cols: 4,
    rows: 4,
    cellCss: 1,
    cellDev: 2,
    Q: 80,
    E8: 10,
    S32: 20,
    frame,
    clamp: (value) => Math.max(0, Math.min(1, value)),
    anchor: 1,
    active: () => time < 48,
  });
  expect(frame).toHaveBeenCalledTimes(3);
  expect(drawImage).toHaveBeenNthCalledWith(1, src, 0, 0, 8, 8, 0, 0, 4, 4);
  expect(getImageData).toHaveBeenCalledTimes(2);
  expect(putImageData).toHaveBeenCalledTimes(2);
  expect(Array.from(putImageData.mock.calls[0][0].data.slice(0, 8))).toEqual([
    188,
    182,
    176,
    255,
    ...transparent,
  ]);
});
