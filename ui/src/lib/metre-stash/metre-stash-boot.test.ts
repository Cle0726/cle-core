// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installMetreStash, startMetreStash, type MetreStashTarget } from "./metre-stash-boot.ts";

describe("K6 metre-stash boot coexistence", () => {
  let previousMode: string | null;

  beforeEach(() => {
    previousMode = document.documentElement.getAttribute("data-laolao-mode");
    document.documentElement.setAttribute("data-laolao-mode", "metre");
    document.body.replaceChildren();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    document.body.replaceChildren();
    if (previousMode === null) {
      document.documentElement.removeAttribute("data-laolao-mode");
    } else {
      document.documentElement.setAttribute("data-laolao-mode", previousMode);
    }
  });

  it("stays inert when window.Pinkie.metreStash is already owned by a legacy injection", () => {
    const legacyApi = Object.freeze({
      paint: () => {},
      stashNow: () => false,
      restore: () => false,
      drop: () => {},
    });
    const fakeTarget: MetreStashTarget = {
      document,
      Pinkie: { metreStash: legacyApi },
    };

    const controller = startMetreStash(fakeTarget);
    expect(controller).toBeNull();
    expect((fakeTarget.Pinkie as Record<string, unknown>).metreStash).toBe(legacyApi);
  });

  it("defers during interactive readyState and publishes frozen Pinkie.metreStash on DOMContentLoaded", () => {
    vi.spyOn(document, "readyState", "get").mockReturnValue("interactive");
    const fakeTarget: MetreStashTarget = {
      document,
      localStorage: window.localStorage,
      innerWidth: 1200,
      innerHeight: 800,
      addEventListener: window.addEventListener.bind(window),
      removeEventListener: window.removeEventListener.bind(window),
    };

    installMetreStash(fakeTarget);
    expect(fakeTarget.Pinkie).toBeUndefined();

    document.dispatchEvent(new Event("DOMContentLoaded"));
    const pinkie = fakeTarget.Pinkie as Record<string, unknown> | undefined;
    expect(pinkie).toBeDefined();
    const api = pinkie?.metreStash as Record<string, unknown> | undefined;
    expect(api).toBeDefined();
    expect(Object.isFrozen(api)).toBe(true);
    expect(typeof api?.paint).toBe("function");
    expect(typeof api?.stashNow).toBe("function");
    expect(typeof api?.restore).toBe("function");
    expect(typeof api?.drop).toBe("function");

    // Second start is a no-op
    expect(startMetreStash(fakeTarget)).toBeNull();
  });
});
