// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  installStudyProgress,
  startStudyProgress,
  type StudyProgressTarget,
} from "./game-progress-boot.ts";

describe("K6 game-progress boot coexistence", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("stays inert when window.Pinkie.studyProgress is already owned by a legacy injection", () => {
    const legacy = {
      guard: () => ({}),
      choice: () => 0,
      drill: () => ({}),
      explain: () => {},
    };
    const fakeTarget: StudyProgressTarget = {
      document,
      Pinkie: { studyProgress: legacy },
    };

    expect(startStudyProgress(fakeTarget)).toBeNull();
    expect((fakeTarget.Pinkie as Record<string, unknown>).studyProgress).toBe(legacy);
  });

  it("defers during interactive readyState and publishes Pinkie.studyProgress on DOMContentLoaded", () => {
    vi.spyOn(document, "readyState", "get").mockReturnValue("interactive");
    const fakeTarget: StudyProgressTarget = {
      document,
      localStorage: window.localStorage,
      addEventListener: () => {},
      removeEventListener: () => {},
    };

    installStudyProgress(fakeTarget);
    expect(fakeTarget.Pinkie).toBeUndefined();

    document.dispatchEvent(new Event("DOMContentLoaded"));
    const pinkie = fakeTarget.Pinkie as Record<string, unknown> | undefined;
    const api = pinkie?.studyProgress as Record<string, unknown> | undefined;
    expect(api).toBeDefined();
    expect(typeof api?.guard).toBe("function");
    expect(typeof api?.choice).toBe("function");
    expect(typeof api?.drill).toBe("function");
    expect(typeof api?.explain).toBe("function");

    // Second start is a no-op
    expect(startStudyProgress(fakeTarget)).toBeNull();
  });
});
