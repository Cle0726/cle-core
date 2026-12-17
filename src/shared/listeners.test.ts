// Listener helper tests cover failure isolation and idempotent unsubscribe.
import { describe, expect, it, vi } from "vitest";
import { notifyListeners, registerListener } from "./listeners.js";

describe("notifyListeners", () => {
  it("delivers the event to every listener in order", () => {
    const calls: string[] = [];
    notifyListeners(
      [(e: string) => calls.push(`a:${e}`), (e: string) => calls.push(`b:${e}`)],
      "x",
    );
    expect(calls).toEqual(["a:x", "b:x"]);
  });

  it("isolates failures and reports them to onError", () => {
    const boom = new Error("boom");
    const after = vi.fn();
    const onError = vi.fn();
    notifyListeners(
      [
        () => {
          throw boom;
        },
        after,
      ],
      1,
      onError,
    );
    expect(onError).toHaveBeenCalledWith(boom);
    expect(after).toHaveBeenCalledWith(1);
  });

  it("swallows failures when no onError is given", () => {
    expect(() =>
      notifyListeners(
        [
          () => {
            throw new Error("x");
          },
        ],
        1,
      ),
    ).not.toThrow();
  });
});

describe("registerListener", () => {
  it("adds the listener and unsubscribes idempotently", () => {
    const set = new Set<(e: number) => void>();
    const fn = vi.fn();
    const off = registerListener(set, fn);
    expect(set.has(fn)).toBe(true);
    expect(off()).toBe(true);
    expect(off()).toBe(false);
    expect(set.size).toBe(0);
  });
});
