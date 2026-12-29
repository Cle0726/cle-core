// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { createCleLine } from "./metre-engine-cle.ts";

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

it.each(["done", "stopped", "failed"])(
  "resumes the same step during %s sign-off",
  async (status) => {
    vi.useFakeTimers();
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({} as never);
    const set = vi.fn();
    class Space {
      set = set;
      dispose = vi.fn();
    }
    const line = createCleLine({
      doc: document,
      win: window,
      createSpace: async () => new Space(),
    });
    const el = document.createElement("div");
    el.innerHTML = '<span class="cle-glyph"></span>';
    const run = {
      status: "running",
      items: [{ id: "1", kind: "command", command: "npm test" }],
      changes: [],
    };
    line.paint(el, run);
    await vi.advanceTimersByTimeAsync(0);
    line.paint(el, run);
    expect(set).toHaveBeenLastCalledWith("test");
    line.paint(el, { ...run, status });
    expect(set).toHaveBeenLastCalledWith(status === "done" ? "done" : "stopped");
    set.mockClear();
    line.paint(el, run);
    line.paint(el, run);
    await vi.advanceTimersByTimeAsync(8000);
    expect(set.mock.calls).toEqual([["test"]]);
    expect(el.querySelector(".cle-glyph--live")).not.toBeNull();
    line.drop();
  },
);

it.each(["drop", "done"])("disposes a late native space after %s", async (boundary) => {
  vi.useFakeTimers();
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({} as never);
  const dispose = vi.fn();
  const set = vi.fn();
  let resolve!: (space: { dispose: typeof dispose; set: typeof set }) => void;
  const createSpace = vi.fn(
    () =>
      new Promise<{ dispose: typeof dispose; set: typeof set }>((done) => {
        resolve = done;
      }),
  );
  const line = createCleLine({ doc: document, win: window, createSpace });
  const el = document.createElement("div");
  el.innerHTML = '<span class="cle-glyph"></span>';
  const run = {
    status: "running",
    items: [{ id: "1", kind: "command", command: "npm test" }],
    changes: [],
  };
  line.paint(el, run);
  await vi.advanceTimersByTimeAsync(0);
  expect(createSpace).toHaveBeenCalledTimes(1);
  if (boundary === "drop") {
    line.drop();
  } else {
    line.paint(el, { ...run, status: "done" });
  }
  resolve({ dispose, set });
  await vi.advanceTimersByTimeAsync(0);
  expect(dispose).toHaveBeenCalledTimes(1);
  expect(set).not.toHaveBeenCalled();
  expect(el.querySelector(".cle-glyph--live")).toBeNull();
  line.drop();
});

it("keeps the thinking animation with 减少动效 on", async () => {
  vi.useFakeTimers();
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({} as never);
  // What the app setting looks like to the page: the attribute and the answered media query.
  vi.stubGlobal("matchMedia", (media: string) => ({ media, matches: media.includes("reduce") }));
  document.documentElement.setAttribute("data-pinkie-reduce-motion", "");
  const createSpace = vi.fn(async () => ({ set: vi.fn(), dispose: vi.fn() }));
  const line = createCleLine({ doc: document, win: window, createSpace });
  const el = document.createElement("div");
  el.innerHTML = '<span class="cle-glyph"></span>';
  const run = {
    status: "running",
    items: [{ id: "1", kind: "command", command: "npm test" }],
    changes: [],
  };
  line.paint(el, run);
  await vi.advanceTimersByTimeAsync(0);
  line.paint(el, run);
  expect(createSpace).toHaveBeenCalledTimes(1);
  expect(el.querySelector(".cle-glyph--live")).not.toBeNull();
  line.drop();
  document.documentElement.removeAttribute("data-pinkie-reduce-motion");
  vi.unstubAllGlobals();
});

it("shows the live signature once it loads, without waiting for another event", async () => {
  vi.useFakeTimers();
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({} as never);
  const set = vi.fn();
  let resolve!: (space: { dispose: () => void; set: typeof set }) => void;
  const line = createCleLine({
    doc: document,
    win: window,
    createSpace: () =>
      new Promise<{ dispose: () => void; set: typeof set }>((done) => {
        resolve = done;
      }),
  });
  const el = document.createElement("div");
  el.innerHTML = '<span class="cle-glyph"></span>';
  document.body.append(el);
  line.paint(el, {
    status: "running",
    items: [{ id: "1", kind: "command", command: "npm test" }],
    changes: [],
  });
  await vi.advanceTimersByTimeAsync(0);
  expect(el.querySelector(".cle-glyph--static")).not.toBeNull();
  resolve({ set, dispose: vi.fn() });
  await vi.advanceTimersByTimeAsync(0);
  expect(el.querySelector(".cle-glyph--live")).not.toBeNull();
  expect(set).toHaveBeenCalledWith("test");
  line.drop();
  el.remove();
});
