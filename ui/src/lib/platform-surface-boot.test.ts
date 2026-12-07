/* @vitest-environment jsdom */

// K6-17 platform-surface boot: native replacement for laolao-platform-surface.js.
import { describe, expect, it, vi } from "vitest";
import { installPlatformSurface } from "./platform-surface-boot.ts";

const LEGACY_KEY = "__pinkieSurface";

function makeTarget(): Record<string, unknown> {
  document.documentElement.setAttribute("data-pinkie-lite", "1");
  const stale = document.createElement("style");
  stale.id = "pinkie-lite";
  document.head.append(stale);
  return { document };
}

describe("installPlatformSurface", () => {
  it("classifies a software renderer and keeps full visuals", () => {
    const target = makeTarget();
    const surface = installPlatformSurface(target, () => "Google SwiftShader");
    expect(surface).toEqual({ software: true, renderer: "Google SwiftShader", lite: false });
    expect(target[LEGACY_KEY]).toBe(surface);
    expect((target.Pinkie as { surface: unknown }).surface).toBe(surface);
    expect(Object.isFrozen(surface)).toBe(true);
  });

  it("treats missing WebGL as software / unavailable", () => {
    const surface = installPlatformSurface(makeTarget(), () => null);
    expect(surface).toEqual({ software: true, renderer: "unavailable", lite: false });
  });

  it("classifies a hardware renderer as not software", () => {
    const surface = installPlatformSurface(makeTarget(), () => "ANGLE (NVIDIA GeForce RTX)");
    expect(surface?.software).toBe(false);
  });

  it("retires the legacy lite attribute and element", () => {
    makeTarget();
    installPlatformSurface({ document }, () => "x");
    expect(document.documentElement.hasAttribute("data-pinkie-lite")).toBe(false);
    expect(document.getElementById("pinkie-lite")).toBeNull();
  });

  it("is inert when a legacy injection already owns __pinkieSurface", () => {
    const legacy = Object.freeze({ software: false, renderer: "legacy", lite: false });
    const target: Record<string, unknown> = { document, [LEGACY_KEY]: legacy };
    expect(installPlatformSurface(target, () => "other")).toBeNull();
    expect(target[LEGACY_KEY]).toBe(legacy);
  });

  it("returns null without a document", () => {
    expect(installPlatformSurface({}, () => "x")).toBeNull();
  });

  it("jsdom has no WebGL: default probe degrades to unavailable", () => {
    const spy = vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
    const surface = installPlatformSurface({ document });
    expect(surface?.renderer).toBe("unavailable");
    spy.mockRestore();
  });

  it("does not clobber a foreign non-object Pinkie global", () => {
    const target: Record<string, unknown> = { document, Pinkie: "legacy" };
    expect(installPlatformSurface(target, () => "x")).not.toBeNull();
    expect(target.Pinkie).toBe("legacy");
  });
});
