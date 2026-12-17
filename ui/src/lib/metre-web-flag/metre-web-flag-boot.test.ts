// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  installMetreWebFlag,
  startMetreWebFlag,
  type MetreWebFlagTarget,
} from "./metre-web-flag-boot.ts";

describe("K6 metre-web-flag boot coexistence", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("stays inert when window.Pinkie.metreWebFlag is already owned", () => {
    const legacy = Object.freeze({ mount: () => {} });
    const fakeTarget: MetreWebFlagTarget = {
      document,
      Pinkie: { metreWebFlag: legacy },
    };

    expect(startMetreWebFlag(fakeTarget)).toBeNull();
    expect((fakeTarget.Pinkie as Record<string, unknown>).metreWebFlag).toBe(legacy);
  });

  it("defers during interactive readyState and publishes frozen Pinkie.metreWebFlag on DOMContentLoaded", () => {
    vi.spyOn(document, "readyState", "get").mockReturnValue("interactive");
    const fakeTarget: MetreWebFlagTarget = {
      document,
      addEventListener: () => {},
      removeEventListener: () => {},
    };

    installMetreWebFlag(fakeTarget);
    expect(fakeTarget.Pinkie).toBeUndefined();

    document.dispatchEvent(new Event("DOMContentLoaded"));
    const pinkie = fakeTarget.Pinkie as Record<string, unknown> | undefined;
    const api = pinkie?.metreWebFlag as Record<string, unknown> | undefined;
    expect(api).toBeDefined();
    expect(Object.isFrozen(api)).toBe(true);
    expect(typeof api?.mount).toBe("function");

    // Second start is a no-op
    expect(startMetreWebFlag(fakeTarget)).toBeNull();
  });
});
