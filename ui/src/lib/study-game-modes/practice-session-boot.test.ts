// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  installPracticeSession,
  startPracticeSession,
  type PracticeSessionTarget,
} from "./practice-session-boot.ts";

describe("K6 game-practice-session boot coexistence", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("stays inert when __pinkieGamePractice or Pinkie.practiceSession is already owned", () => {
    const targetWithLegacyFlag: PracticeSessionTarget = { document };
    Reflect.set(targetWithLegacyFlag, "__pinkieGamePractice", true);
    expect(startPracticeSession(targetWithLegacyFlag)).toBeNull();

    const legacyApi = {
      home: () => {},
      session: () => {},
      resume: () => {},
      terms: () => {},
      history: () => {},
    };
    const targetWithApi: PracticeSessionTarget = {
      document,
      Pinkie: { practiceSession: legacyApi },
    };
    expect(startPracticeSession(targetWithApi)).toBeNull();
    expect((targetWithApi.Pinkie as Record<string, unknown>).practiceSession).toBe(legacyApi);
  });

  it("defers during interactive readyState and publishes Pinkie.practiceSession on DOMContentLoaded", () => {
    vi.spyOn(document, "readyState", "get").mockReturnValue("interactive");
    const fakeTarget: PracticeSessionTarget = {
      document,
      localStorage: window.localStorage,
      sessionStorage: window.sessionStorage,
      addEventListener: () => {},
      removeEventListener: () => {},
    };

    installPracticeSession(fakeTarget);
    expect(fakeTarget.Pinkie).toBeUndefined();

    document.dispatchEvent(new Event("DOMContentLoaded"));
    const pinkie = fakeTarget.Pinkie as Record<string, unknown> | undefined;
    const api = pinkie?.practiceSession as Record<string, unknown> | undefined;
    expect(api).toBeDefined();
    expect(typeof api?.home).toBe("function");
    expect(typeof api?.session).toBe("function");
    expect(typeof api?.resume).toBe("function");
    expect(typeof api?.terms).toBe("function");
    expect(typeof api?.history).toBe("function");

    // Second start is a no-op
    expect(startPracticeSession(fakeTarget)).toBeNull();
  });
});
