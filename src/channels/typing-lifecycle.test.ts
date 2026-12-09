// Typing lifecycle tests cover keepalive interval, in-flight suppression, and stop.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createTypingKeepaliveLoop } from "./typing-lifecycle.js";

describe("createTypingKeepaliveLoop", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("ticks on each interval until stopped", async () => {
    const onTick = vi.fn();
    const loop = createTypingKeepaliveLoop({ intervalMs: 1000, onTick });
    loop.start();
    expect(loop.isRunning()).toBe(true);
    await vi.advanceTimersByTimeAsync(3000);
    expect(onTick).toHaveBeenCalledTimes(3);
    loop.stop();
    expect(loop.isRunning()).toBe(false);
    await vi.advanceTimersByTimeAsync(3000);
    expect(onTick).toHaveBeenCalledTimes(3);
  });

  it("does not start with a non-positive interval", () => {
    const loop = createTypingKeepaliveLoop({ intervalMs: 0, onTick: vi.fn() });
    loop.start();
    expect(loop.isRunning()).toBe(false);
  });

  it("ignores a second start while running", async () => {
    const onTick = vi.fn();
    const loop = createTypingKeepaliveLoop({ intervalMs: 1000, onTick });
    loop.start();
    loop.start();
    await vi.advanceTimersByTimeAsync(1000);
    expect(onTick).toHaveBeenCalledTimes(1);
    loop.stop();
  });

  it("suppresses overlapping ticks while one is in flight", async () => {
    let release: () => void = () => {};
    const onTick = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          release = resolve;
        }),
    );
    const loop = createTypingKeepaliveLoop({ intervalMs: 1000, onTick });
    const first = loop.tick();
    await loop.tick();
    expect(onTick).toHaveBeenCalledTimes(1);
    release();
    await first;
    const second = loop.tick();
    release();
    await second;
    expect(onTick).toHaveBeenCalledTimes(2);
  });

  it("clears the in-flight flag when onTick throws", async () => {
    const onTick = vi.fn().mockRejectedValueOnce(new Error("x")).mockResolvedValue(undefined);
    const loop = createTypingKeepaliveLoop({ intervalMs: 1000, onTick });
    await expect(loop.tick()).rejects.toThrow("x");
    await loop.tick();
    expect(onTick).toHaveBeenCalledTimes(2);
  });

  it("stop is a no-op when not running", () => {
    const loop = createTypingKeepaliveLoop({ intervalMs: 1000, onTick: vi.fn() });
    expect(() => loop.stop()).not.toThrow();
  });
});
