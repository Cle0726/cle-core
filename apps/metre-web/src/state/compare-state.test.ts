import { describe, expect, it } from "vitest";
import {
  bothSidesTerminal,
  canDiscardBoth,
  canKeepSide,
  canResolve,
  focusOrder,
  getSide,
  isResolved,
  isSideTerminal,
  nextFocusTarget,
  resolveDiscardBoth,
  resolveKeepSide,
  type CompareModel,
  type CompareSideState,
} from "./compare-state.js";

function side(overrides: Partial<CompareSideState> = {}): CompareSideState {
  return {
    id: "a",
    label: "A",
    status: "streaming",
    text: "",
    ...overrides,
  };
}

function model(a: Partial<CompareSideState>, b: Partial<CompareSideState>): CompareModel {
  return {
    sides: [side({ id: "a", label: "A", ...a }), side({ id: "b", label: "B", ...b })],
    resolution: null,
  };
}

describe("isSideTerminal", () => {
  it("is false while streaming", () => {
    expect(isSideTerminal(side({ status: "streaming" }))).toBe(false);
  });

  it("is true once complete", () => {
    expect(isSideTerminal(side({ status: "complete" }))).toBe(true);
  });

  it("is true once errored", () => {
    expect(isSideTerminal(side({ status: "error" }))).toBe(true);
  });
});

describe("bothSidesTerminal / canResolve", () => {
  it("false if either side is still streaming", () => {
    const m = model({ status: "complete" }, { status: "streaming" });
    expect(bothSidesTerminal(m)).toBe(false);
    expect(canResolve(m)).toBe(false);
  });

  it("true once both sides are complete", () => {
    const m = model({ status: "complete" }, { status: "complete" });
    expect(bothSidesTerminal(m)).toBe(true);
    expect(canResolve(m)).toBe(true);
  });

  it("true once both sides are terminal even if one errored", () => {
    const m = model({ status: "complete" }, { status: "error", errorMessage: "boom" });
    expect(bothSidesTerminal(m)).toBe(true);
    expect(canResolve(m)).toBe(true);
  });

  it("false again once a resolution has been made", () => {
    const resolved: CompareModel = {
      ...model({ status: "complete" }, { status: "complete" }),
      resolution: { kind: "discard-both" },
    };
    expect(isResolved(resolved)).toBe(true);
    expect(canResolve(resolved)).toBe(false);
  });
});

describe("getSide", () => {
  it("returns the matching side", () => {
    const m = model({ status: "complete", text: "hello" }, {});
    expect(getSide(m, "a").text).toBe("hello");
  });

  it("throws for an unknown id (defensive, should never happen with the fixed tuple)", () => {
    const m = model({}, {});
    expect(() => getSide(m, "z" as never)).toThrow(/unknown side id/);
  });
});

describe("canKeepSide", () => {
  it("disabled while not resolvable yet", () => {
    const m = model({ status: "complete" }, { status: "streaming" });
    expect(canKeepSide(m, "a")).toBe(false);
  });

  it("enabled for a completed side once both are terminal", () => {
    const m = model({ status: "complete" }, { status: "error", errorMessage: "boom" });
    expect(canKeepSide(m, "a")).toBe(true);
  });

  it("disabled for a side that itself errored -- cannot keep a failed answer", () => {
    const m = model({ status: "complete" }, { status: "error", errorMessage: "boom" });
    expect(canKeepSide(m, "b")).toBe(false);
  });

  it("disabled once already resolved", () => {
    const m: CompareModel = {
      ...model({ status: "complete" }, { status: "complete" }),
      resolution: { kind: "keep", sideId: "a" },
    };
    expect(canKeepSide(m, "b")).toBe(false);
  });
});

describe("canDiscardBoth", () => {
  it("disabled while streaming", () => {
    expect(canDiscardBoth(model({ status: "streaming" }, { status: "complete" }))).toBe(false);
  });

  it("enabled once both terminal, even if both errored", () => {
    const m = model(
      { status: "error", errorMessage: "x" },
      { status: "error", errorMessage: "y" },
    );
    expect(canDiscardBoth(m)).toBe(true);
  });
});

describe("resolveKeepSide", () => {
  it("sets the resolution when allowed", () => {
    const m = model({ status: "complete" }, { status: "complete" });
    const next = resolveKeepSide(m, "b");
    expect(next.resolution).toEqual({ kind: "keep", sideId: "b" });
  });

  it("is a no-op (returns the same model) when not allowed", () => {
    const m = model({ status: "streaming" }, { status: "complete" });
    const next = resolveKeepSide(m, "b");
    expect(next).toBe(m);
  });

  it("is a no-op for a side that errored", () => {
    const m = model({ status: "complete" }, { status: "error", errorMessage: "boom" });
    const next = resolveKeepSide(m, "b");
    expect(next).toBe(m);
  });
});

describe("resolveDiscardBoth", () => {
  it("sets discard-both when allowed", () => {
    const m = model({ status: "complete" }, { status: "complete" });
    const next = resolveDiscardBoth(m);
    expect(next.resolution).toEqual({ kind: "discard-both" });
  });

  it("is a no-op when not yet resolvable", () => {
    const m = model({ status: "streaming" }, { status: "streaming" });
    const next = resolveDiscardBoth(m);
    expect(next).toBe(m);
  });

  it("is a no-op once already resolved (idempotent, no double-resolution)", () => {
    const resolved: CompareModel = {
      ...model({ status: "complete" }, { status: "complete" }),
      resolution: { kind: "keep", sideId: "a" },
    };
    const next = resolveDiscardBoth(resolved);
    expect(next).toBe(resolved);
  });
});

describe("keyboard focus order", () => {
  it("exposes the three roving targets in a-then-b-then-discard order", () => {
    expect(focusOrder()).toEqual(["a", "b", "discard-both"]);
  });

  it("advances forward and wraps from the last target to the first", () => {
    expect(nextFocusTarget("a", 1)).toBe("b");
    expect(nextFocusTarget("b", 1)).toBe("discard-both");
    expect(nextFocusTarget("discard-both", 1)).toBe("a");
  });

  it("advances backward and wraps from the first target to the last", () => {
    expect(nextFocusTarget("a", -1)).toBe("discard-both");
    expect(nextFocusTarget("discard-both", -1)).toBe("b");
    expect(nextFocusTarget("b", -1)).toBe("a");
  });
});
