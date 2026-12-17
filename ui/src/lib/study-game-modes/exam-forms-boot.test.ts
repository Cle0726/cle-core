// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { installExamForms, startExamForms, type ExamFormsTarget } from "./exam-forms-boot.ts";

describe("K6 game-exam-forms boot coexistence", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("stays inert when window.Pinkie.studyExam.forms is already owned by a legacy injection", () => {
    const legacy = () => ({});
    const fakeTarget: ExamFormsTarget = {
      document,
      Pinkie: { studyExam: { forms: legacy } },
    };

    expect(startExamForms(fakeTarget)).toBeNull();
    expect(
      ((fakeTarget.Pinkie as Record<string, unknown>).studyExam as Record<string, unknown>).forms,
    ).toBe(legacy);
  });

  it("defers during interactive readyState and publishes Pinkie.studyExam.forms on DOMContentLoaded", () => {
    vi.spyOn(document, "readyState", "get").mockReturnValue("interactive");
    const fakeTarget: ExamFormsTarget = {
      document,
      addEventListener: () => {},
    };

    installExamForms(fakeTarget);
    expect(fakeTarget.Pinkie).toBeUndefined();

    document.dispatchEvent(new Event("DOMContentLoaded"));
    const exam = (fakeTarget.Pinkie as Record<string, unknown> | undefined)?.studyExam as
      | Record<string, unknown>
      | undefined;
    const formsFactory = exam?.forms as (() => Record<string, unknown>) | undefined;
    expect(typeof formsFactory).toBe("function");
    const api = formsFactory ? formsFactory() : {};
    expect(typeof api.parseTermList).toBe("function");
    expect(typeof api.parseTermExamples).toBe("function");
    expect(typeof api.createWritingForm).toBe("function");

    // Second start is a no-op
    expect(startExamForms(fakeTarget)).toBeNull();
  });
});
