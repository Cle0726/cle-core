// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { createSideLabels } from "./metre-engine-side.ts";

afterEach(() => {
  vi.useRealTimers();
});

it.each([100, 400])("preserves navigation refresh when a read takes %i ms", async (elapsed) => {
  vi.useFakeTimers();
  let finish!: () => void;
  const first = new Promise<void>((resolve) => {
    finish = resolve;
  });
  const rpc = vi.fn().mockResolvedValue({ sessions: {} }).mockReturnValueOnce(first);
  const side = createSideLabels({ doc: document, rpc, active: () => true, isMetre: () => true });
  try {
    const pending = side.refresh();
    side.soon(300);
    await vi.advanceTimersByTimeAsync(elapsed);
    expect(rpc).toHaveBeenCalledTimes(1);
    finish();
    await pending;
    if (elapsed < 300) {
      await vi.advanceTimersByTimeAsync(299 - elapsed);
      expect(rpc).toHaveBeenCalledTimes(1);
    }
    await vi.advanceTimersByTimeAsync(1);
    expect(rpc).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(14998);
    expect(rpc).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(2);
    expect(rpc).toHaveBeenCalledTimes(3);
  } finally {
    side.dispose();
    expect(vi.getTimerCount()).toBe(0);
  }
});

it("does not restart pending refreshes after disposal", async () => {
  vi.useFakeTimers();
  const rpc = vi.fn().mockResolvedValue({ sessions: {} });
  const side = createSideLabels({ doc: document, rpc, active: () => true, isMetre: () => true });
  const pending = side.refresh();
  void side.refresh();
  void side.refresh();
  side.dispose();
  await pending;
  expect(vi.getTimerCount()).toBe(0);
  expect(rpc).toHaveBeenCalledTimes(1);
});
