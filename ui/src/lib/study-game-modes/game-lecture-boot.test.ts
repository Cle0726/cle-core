// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  installStudyLecture,
  startStudyLecture,
  type StudyLectureTarget,
} from "./game-lecture-boot.ts";

describe("K6 game-lecture boot coexistence", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("stays inert when window.Pinkie.studyLecture is already owned by a legacy injection", () => {
    const legacy = Object.freeze({
      lectureNode: () => document.createElement("div"),
      makeControls: () => ({}),
      makeExplanation: () => [],
    });
    const fakeTarget: StudyLectureTarget = {
      document,
      Pinkie: { studyLecture: legacy },
    };

    expect(startStudyLecture(fakeTarget)).toBeNull();
    expect((fakeTarget.Pinkie as Record<string, unknown>).studyLecture).toBe(legacy);
  });

  it("defers during interactive readyState and publishes frozen Pinkie.studyLecture on DOMContentLoaded", () => {
    vi.spyOn(document, "readyState", "get").mockReturnValue("interactive");
    const fakeTarget: StudyLectureTarget = {
      document,
      localStorage: window.localStorage,
      addEventListener: () => {},
      removeEventListener: () => {},
    };

    installStudyLecture(fakeTarget);
    expect(fakeTarget.Pinkie).toBeUndefined();

    document.dispatchEvent(new Event("DOMContentLoaded"));
    const pinkie = fakeTarget.Pinkie as Record<string, unknown> | undefined;
    const api = pinkie?.studyLecture as Record<string, unknown> | undefined;
    expect(api).toBeDefined();
    expect(Object.isFrozen(api)).toBe(true);
    expect(typeof api?.lectureNode).toBe("function");
    expect(typeof api?.makeControls).toBe("function");
    expect(typeof api?.makeExplanation).toBe("function");

    // Second start is a no-op
    expect(startStudyLecture(fakeTarget)).toBeNull();
  });
});
