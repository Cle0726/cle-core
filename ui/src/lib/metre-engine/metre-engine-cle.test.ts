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
    const line = createCleLine({ doc: document, win: window, loadSpace: async () => Space });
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
