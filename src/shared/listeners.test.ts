import { describe, expect, it, vi } from "vitest";
import { notifyListeners, registerListener } from "./listeners.js";

describe("notifyListeners", () => {
  it("calls every listener with the event", () => {
    const a = vi.fn();
    const b = vi.fn();
    notifyListeners([a, b], "evt");
    expect(a).toHaveBeenCalledWith("evt");
    expect(b).toHaveBeenCalledWith("evt");
  });

  it("isolates listener failures and reports them", () => {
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
    expect(after).toHaveBeenCalledWith(1);
    expect(onError).toHaveBeenCalledWith(boom);
  });

  it("swallows failures when no error handler is given", () => {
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
    const set = new Set<(event: number) => void>();
    const listener = vi.fn();
    const unsubscribe = registerListener(set, listener);
    expect(set.has(listener)).toBe(true);
    unsubscribe();
    expect(set.has(listener)).toBe(false);
    expect(() => unsubscribe()).not.toThrow();
  });
});
