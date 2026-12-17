// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { installExamReview, startExamReview, type ExamReviewTarget } from "./exam-review-boot.ts";

describe("K6 game-exam-review boot coexistence", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("stays inert when window.Pinkie.studyExam.review is already owned by a legacy injection", () => {
    const legacy = () => ({});
    const fakeTarget: ExamReviewTarget = {
      document,
      Pinkie: { studyExam: { review: legacy } },
    };

    expect(startExamReview(fakeTarget)).toBeNull();
    expect(
      ((fakeTarget.Pinkie as Record<string, unknown>).studyExam as Record<string, unknown>).review,
    ).toBe(legacy);
  });

  it("defers during interactive readyState and publishes Pinkie.studyExam.review on DOMContentLoaded", () => {
    vi.spyOn(document, "readyState", "get").mockReturnValue("interactive");
    const fakeTarget: ExamReviewTarget = {
      document,
      addEventListener: () => {},
    };

    installExamReview(fakeTarget);
    expect(fakeTarget.Pinkie).toBeUndefined();

    document.dispatchEvent(new Event("DOMContentLoaded"));
    const exam = (fakeTarget.Pinkie as Record<string, unknown> | undefined)?.studyExam as
      | Record<string, unknown>
      | undefined;
    expect(typeof exam?.review).toBe("function");

    // Second start is a no-op
    expect(startExamReview(fakeTarget)).toBeNull();
  });
});
