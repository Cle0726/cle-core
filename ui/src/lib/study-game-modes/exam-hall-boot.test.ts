// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { installExamHall, startExamHall, type ExamHallTarget } from "./exam-hall-boot.ts";

describe("K6 game-exam-hall boot coexistence", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("stays inert when window.Pinkie.studyExam.hall is already owned by a legacy injection", () => {
    const legacy = () => () => undefined;
    const fakeTarget: ExamHallTarget = {
      document,
      Pinkie: { studyExam: { hall: legacy } },
    };

    expect(startExamHall(fakeTarget)).toBeNull();
    expect(
      ((fakeTarget.Pinkie as Record<string, unknown>).studyExam as Record<string, unknown>).hall,
    ).toBe(legacy);
  });

  it("defers during interactive readyState and publishes Pinkie.studyExam.hall on DOMContentLoaded", () => {
    vi.spyOn(document, "readyState", "get").mockReturnValue("interactive");
    const fakeTarget: ExamHallTarget = {
      document,
      addEventListener: () => {},
    };

    installExamHall(fakeTarget);
    expect(fakeTarget.Pinkie).toBeUndefined();

    document.dispatchEvent(new Event("DOMContentLoaded"));
    const exam = (fakeTarget.Pinkie as Record<string, unknown> | undefined)?.studyExam as
      | Record<string, unknown>
      | undefined;
    expect(typeof exam?.hall).toBe("function");

    // Second start is a no-op
    expect(startExamHall(fakeTarget)).toBeNull();
  });
});
