import { describe, expect, it } from "vitest";
import {
  isCancellableReviewPhase,
  isIdleReviewPhase,
  isTerminalReviewPhase,
  reviewDismissDelayMs,
  reviewPhaseText,
  reviewPollDelayMs,
  reviewStatusText,
  tierLabel,
} from "./text.js";

describe("tierLabel", () => {
  it("maps each known tier to its display label", () => {
    expect(tierLabel("ultra")).toBe("Ultra");
    expect(tierLabel("max")).toBe("Max");
    expect(tierLabel("xhigh")).toBe("XHigh");
    expect(tierLabel("adaptive")).toBe("Adaptive");
    expect(tierLabel("boost")).toBe("加强档");
    expect(tierLabel("full")).toBe("全开档");
    expect(tierLabel("marathon")).toBe("长跑档");
  });

  it("falls back to Max for an unknown or missing tier", () => {
    expect(tierLabel("nope")).toBe("Max");
    expect(tierLabel(undefined)).toBe("Max");
    expect(tierLabel(null)).toBe("Max");
    expect(tierLabel(123)).toBe("Max");
  });
});

describe("reviewPhaseText", () => {
  it("returns the mapped copy for each of the 7 REVIEW_TEXT phases", () => {
    expect(reviewPhaseText("reviewing")).toBe("碧琪在核对交付");
    expect(reviewPhaseText("passed")).toBe("交付核对通过");
    expect(reviewPhaseText("fixed")).toBe("已按核对结果修正");
  });

  it("defaults the issue count to 1 when missing", () => {
    expect(reviewPhaseText("fixing", {})).toBe("发现 1 处问题，正在修正");
    expect(reviewPhaseText("unresolved", {})).toBe("核对后仍有 1 处问题，回复里已说明");
  });

  it("uses the given issue count when present", () => {
    expect(reviewPhaseText("fixing", { issues: 3 })).toBe("发现 3 处问题，正在修正");
    expect(reviewPhaseText("unresolved", { issues: 5 })).toBe("核对后仍有 5 处问题，回复里已说明");
  });

  it("treats a zero issue count as falsy and defaults to 1 (matches `status.issues || 1`)", () => {
    expect(reviewPhaseText("fixing", { issues: 0 })).toBe("发现 1 处问题，正在修正");
  });

  it("returns undefined for idle/skipped/unchecked/answering phases (no mapped text)", () => {
    expect(reviewPhaseText("idle")).toBeUndefined();
    expect(reviewPhaseText("skipped")).toBeUndefined();
    expect(reviewPhaseText("unchecked")).toBeUndefined();
    expect(reviewPhaseText("answering")).toBeUndefined();
  });

  it("returns undefined for an unknown or non-string phase", () => {
    expect(reviewPhaseText("bogus")).toBeUndefined();
    expect(reviewPhaseText(undefined)).toBeUndefined();
    expect(reviewPhaseText(null)).toBeUndefined();
  });
});

describe("reviewStatusText", () => {
  it("joins tier label and phase text with a middle dot", () => {
    expect(reviewStatusText("ultra", "reviewing")).toBe("Ultra · 碧琪在核对交付");
    expect(reviewStatusText("max", "fixing", { issues: 2 })).toBe("Max · 发现 2 处问题，正在修正");
  });

  it("falls back to the Max tier label when the tier is unknown", () => {
    expect(reviewStatusText("unknown-tier", "passed")).toBe("Max · 交付核对通过");
  });

  it("returns undefined when the phase has no mapped text", () => {
    expect(reviewStatusText("max", "idle")).toBeUndefined();
    expect(reviewStatusText("max", "answering")).toBeUndefined();
  });
});

describe("isTerminalReviewPhase", () => {
  it("is true only for passed/fixed/unresolved", () => {
    expect(isTerminalReviewPhase("passed")).toBe(true);
    expect(isTerminalReviewPhase("fixed")).toBe(true);
    expect(isTerminalReviewPhase("unresolved")).toBe(true);
  });

  it("is false for every other phase, including non-strings", () => {
    expect(isTerminalReviewPhase("reviewing")).toBe(false);
    expect(isTerminalReviewPhase("fixing")).toBe(false);
    expect(isTerminalReviewPhase("idle")).toBe(false);
    expect(isTerminalReviewPhase("skipped")).toBe(false);
    expect(isTerminalReviewPhase("unchecked")).toBe(false);
    expect(isTerminalReviewPhase("answering")).toBe(false);
    expect(isTerminalReviewPhase(undefined)).toBe(false);
  });
});

describe("isIdleReviewPhase", () => {
  it("is true only for idle/skipped/unchecked", () => {
    expect(isIdleReviewPhase("idle")).toBe(true);
    expect(isIdleReviewPhase("skipped")).toBe(true);
    expect(isIdleReviewPhase("unchecked")).toBe(true);
  });

  it("is false for every other phase", () => {
    expect(isIdleReviewPhase("reviewing")).toBe(false);
    expect(isIdleReviewPhase("passed")).toBe(false);
    expect(isIdleReviewPhase("answering")).toBe(false);
    expect(isIdleReviewPhase(null)).toBe(false);
  });
});

describe("isCancellableReviewPhase", () => {
  it("is true only for reviewing/fixing", () => {
    expect(isCancellableReviewPhase("reviewing")).toBe(true);
    expect(isCancellableReviewPhase("fixing")).toBe(true);
  });

  it("is false for terminal and idle phases", () => {
    expect(isCancellableReviewPhase("passed")).toBe(false);
    expect(isCancellableReviewPhase("fixed")).toBe(false);
    expect(isCancellableReviewPhase("unresolved")).toBe(false);
    expect(isCancellableReviewPhase("idle")).toBe(false);
    expect(isCancellableReviewPhase("answering")).toBe(false);
  });
});

describe("reviewDismissDelayMs", () => {
  it("gives unresolved extra time to read (5000ms) vs other terminal phases (2600ms)", () => {
    expect(reviewDismissDelayMs("unresolved")).toBe(5000);
    expect(reviewDismissDelayMs("passed")).toBe(2600);
    expect(reviewDismissDelayMs("fixed")).toBe(2600);
  });
});

describe("reviewPollDelayMs", () => {
  it("polls slower (8000ms) while answering, faster (4000ms) otherwise", () => {
    expect(reviewPollDelayMs("answering")).toBe(8000);
    expect(reviewPollDelayMs("reviewing")).toBe(4000);
    expect(reviewPollDelayMs("idle")).toBe(4000);
  });
});
