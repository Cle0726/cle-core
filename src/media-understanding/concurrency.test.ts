// Concurrency wrapper tests cover result ordering, failure tolerance, limits,
// and verbose-only failure logging.
import { beforeEach, describe, expect, it, vi } from "vitest";

const globalsMock = vi.hoisted(() => ({
  logVerbose: vi.fn(),
  shouldLogVerbose: vi.fn(() => false),
}));

vi.mock("../globals.js", () => globalsMock);

import { runWithConcurrency } from "./concurrency.js";

describe("runWithConcurrency", () => {
  beforeEach(() => {
    globalsMock.logVerbose.mockClear();
    globalsMock.shouldLogVerbose.mockReset();
    globalsMock.shouldLogVerbose.mockReturnValue(false);
  });

  it("returns an empty list for no tasks", async () => {
    await expect(runWithConcurrency([], 3)).resolves.toEqual([]);
  });

  it("preserves task order in results", async () => {
    const tasks = [
      async () => {
        await new Promise<void>((resolve) => {
          setTimeout(resolve, 15);
        });
        return "a";
      },
      async () => "b",
      async () => "c",
    ];
    await expect(runWithConcurrency(tasks, 3)).resolves.toEqual(["a", "b", "c"]);
  });

  it("keeps successful results when a task fails", async () => {
    const tasks = [
      async () => "ok-1",
      async () => {
        throw new Error("boom");
      },
      async () => "ok-2",
    ];
    const results = await runWithConcurrency(tasks, 2);
    expect(results[0]).toBe("ok-1");
    expect(results[2]).toBe("ok-2");
    expect(results[1]).toBeUndefined();
  });

  it("does not log failures when verbose logging is off", async () => {
    await runWithConcurrency(
      [
        async () => {
          throw new Error("quiet");
        },
      ],
      1,
    );
    expect(globalsMock.logVerbose).not.toHaveBeenCalled();
  });

  it("logs failures when verbose logging is on", async () => {
    globalsMock.shouldLogVerbose.mockReturnValue(true);
    await runWithConcurrency(
      [
        async () => {
          throw new Error("loud");
        },
      ],
      1,
    );
    expect(globalsMock.logVerbose).toHaveBeenCalledTimes(1);
    expect(globalsMock.logVerbose.mock.calls[0]?.[0]).toContain("Media understanding task failed");
    expect(globalsMock.logVerbose.mock.calls[0]?.[0]).toContain("loud");
  });

  it("never runs more tasks at once than the limit", async () => {
    let active = 0;
    let peak = 0;
    const makeTask = () => async () => {
      active += 1;
      peak = Math.max(peak, active);
      await new Promise<void>((resolve) => {
        setTimeout(resolve, 5);
      });
      active -= 1;
      return true;
    };
    await runWithConcurrency(Array.from({ length: 6 }, makeTask), 2);
    // Both workers claim a task synchronously, so a working pool always peaks at exactly the limit.
    expect(peak).toBe(2);
  });
});
