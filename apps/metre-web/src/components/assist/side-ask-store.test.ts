import { describe, expect, it } from "vitest";
import {
  dismissSideAsk,
  failSideAsk,
  hasSideAskResult,
  IDLE_SIDE_ASK_STATE,
  isSideAskPending,
  resolveSideAsk,
  submitSideAsk,
} from "./side-ask-store.ts";

describe("submitSideAsk", () => {
  it("starts a pending state with the given question", () => {
    expect(submitSideAsk("what time is it?")).toEqual({ status: "pending", question: "what time is it?" });
  });

  it("replaces an answered card with a fresh pending one", () => {
    const answered = resolveSideAsk(submitSideAsk("q1"), "q1", "a1");
    expect(submitSideAsk("q2")).toEqual({ status: "pending", question: "q2" });
    expect(answered.status).toBe("answered"); // original state object is untouched
  });
});

describe("resolveSideAsk", () => {
  it("moves a matching pending state to answered", () => {
    const pending = submitSideAsk("q1");
    expect(resolveSideAsk(pending, "q1", "the answer")).toEqual({
      status: "answered",
      question: "q1",
      answer: "the answer",
    });
  });

  it("ignores a resolution for a question that is not the current pending one (stale response)", () => {
    const pending = submitSideAsk("q2");
    expect(resolveSideAsk(pending, "q1", "stale answer")).toBe(pending);
  });

  it("ignores a resolution when the state is not pending at all", () => {
    expect(resolveSideAsk(IDLE_SIDE_ASK_STATE, "q1", "answer")).toBe(IDLE_SIDE_ASK_STATE);
  });
});

describe("failSideAsk", () => {
  it("moves a matching pending state to failed", () => {
    const pending = submitSideAsk("q1");
    expect(failSideAsk(pending, "q1", "network error")).toEqual({
      status: "failed",
      question: "q1",
      errorMessage: "network error",
    });
  });

  it("ignores a failure for a stale question", () => {
    const pending = submitSideAsk("q2");
    expect(failSideAsk(pending, "q1", "late error")).toBe(pending);
  });
});

describe("dismissSideAsk", () => {
  it("returns to idle from answered or failed", () => {
    const answered = resolveSideAsk(submitSideAsk("q1"), "q1", "a");
    expect(dismissSideAsk(answered)).toBe(IDLE_SIDE_ASK_STATE);
    const failed = failSideAsk(submitSideAsk("q1"), "q1", "e");
    expect(dismissSideAsk(failed)).toBe(IDLE_SIDE_ASK_STATE);
  });

  it("is a no-op (same reference) when already idle", () => {
    expect(dismissSideAsk(IDLE_SIDE_ASK_STATE)).toBe(IDLE_SIDE_ASK_STATE);
  });
});

describe("isSideAskPending / hasSideAskResult", () => {
  it("isSideAskPending is true only for pending", () => {
    expect(isSideAskPending(IDLE_SIDE_ASK_STATE)).toBe(false);
    expect(isSideAskPending(submitSideAsk("q1"))).toBe(true);
  });

  it("hasSideAskResult is true for answered and failed, false otherwise", () => {
    expect(hasSideAskResult(IDLE_SIDE_ASK_STATE)).toBe(false);
    expect(hasSideAskResult(submitSideAsk("q1"))).toBe(false);
    expect(hasSideAskResult(resolveSideAsk(submitSideAsk("q1"), "q1", "a"))).toBe(true);
    expect(hasSideAskResult(failSideAsk(submitSideAsk("q1"), "q1", "e"))).toBe(true);
  });
});
