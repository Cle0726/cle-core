// Dispatch-result tests cover visible/final delivery detection for channel turns.
import { describe, expect, it } from "vitest";
import {
  EMPTY_CHANNEL_TURN_DISPATCH_COUNTS,
  hasFinalChannelTurnDispatch,
  hasVisibleChannelTurnDispatch,
  resolveChannelTurnDispatchCounts,
} from "./dispatch-result.js";

describe("resolveChannelTurnDispatchCounts", () => {
  it("returns zero counts for null and undefined results", () => {
    expect(resolveChannelTurnDispatchCounts(null)).toEqual({ tool: 0, block: 0, final: 0 });
    expect(resolveChannelTurnDispatchCounts(undefined)).toEqual(EMPTY_CHANNEL_TURN_DISPATCH_COUNTS);
  });

  it("fills missing kinds with zero", () => {
    expect(resolveChannelTurnDispatchCounts({ counts: { final: 2 } })).toEqual({
      tool: 0,
      block: 0,
      final: 2,
    });
  });

  it("does not mutate the shared empty counts", () => {
    const counts = resolveChannelTurnDispatchCounts({ counts: { tool: 3 } });
    counts.tool = 9;
    expect(EMPTY_CHANNEL_TURN_DISPATCH_COUNTS.tool).toBe(0);
  });
});

describe("hasVisibleChannelTurnDispatch", () => {
  it("is false without any signal", () => {
    expect(hasVisibleChannelTurnDispatch(null)).toBe(false);
    expect(hasVisibleChannelTurnDispatch({ counts: { tool: 0, block: 0, final: 0 } })).toBe(false);
  });

  it("is true for any positive count", () => {
    expect(hasVisibleChannelTurnDispatch({ counts: { tool: 1 } })).toBe(true);
    expect(hasVisibleChannelTurnDispatch({ counts: { block: 1 } })).toBe(true);
    expect(hasVisibleChannelTurnDispatch({ counts: { final: 1 } })).toBe(true);
  });

  it("is true for queuedFinal and observed delivery on the result", () => {
    expect(hasVisibleChannelTurnDispatch({ queuedFinal: true })).toBe(true);
    expect(hasVisibleChannelTurnDispatch({ observedReplyDelivery: true })).toBe(true);
  });

  it("honors extra delivery signals even with a null result", () => {
    expect(hasVisibleChannelTurnDispatch(null, { observedReplyDelivery: true })).toBe(true);
    expect(hasVisibleChannelTurnDispatch(null, { fallbackDelivered: true })).toBe(true);
    expect(hasVisibleChannelTurnDispatch(null, { deliverySummaryDelivered: true })).toBe(true);
    expect(hasVisibleChannelTurnDispatch(null, { fallbackDelivered: false })).toBe(false);
  });
});

describe("hasFinalChannelTurnDispatch", () => {
  it("ignores tool and block counts and observed delivery", () => {
    expect(
      hasFinalChannelTurnDispatch({
        counts: { tool: 2, block: 2 },
        observedReplyDelivery: true,
      }),
    ).toBe(false);
  });

  it("is true for final count or queuedFinal", () => {
    expect(hasFinalChannelTurnDispatch({ counts: { final: 1 } })).toBe(true);
    expect(hasFinalChannelTurnDispatch({ queuedFinal: true })).toBe(true);
  });

  it("is true for fallback or summary signals", () => {
    expect(hasFinalChannelTurnDispatch(undefined, { fallbackDelivered: true })).toBe(true);
    expect(hasFinalChannelTurnDispatch(undefined, { deliverySummaryDelivered: true })).toBe(true);
    expect(hasFinalChannelTurnDispatch(undefined)).toBe(false);
  });
});
