import { afterEach, describe, expect, it } from "vitest";
import { installSplashImmersionBoot } from "./immersion-boot.ts";

describe("splash-immersion-boot", () => {
  afterEach(() => {
    delete (window as unknown as { Pinkie?: Record<string, unknown> }).Pinkie;
    document.documentElement.removeAttribute("data-laolao-mode");
    document.documentElement.removeAttribute("data-r2-off");
  });

  it("publishes a frozen window.Pinkie.splashImmersion API without attaching global listeners", () => {
    const api = installSplashImmersionBoot();
    expect(api).not.toBeNull();
    expect(Object.isFrozen(api)).toBe(true);
    expect(
      (window as unknown as { Pinkie?: Record<string, unknown> }).Pinkie?.splashImmersion,
    ).toBe(api);

    document.documentElement.setAttribute("data-laolao-mode", "thinking");
    expect(api!.currentImmersionMode(document.documentElement)).toBe("thinking");

    const energy = api!.createImmersionEnergyState();
    api!.bumpImmersionEnergy(energy, 0.3);
    expect(energy.energy).toBeCloseTo(0.3, 5);
    expect(api!.decayImmersionEnergy(energy)).toBe(true);

    const controller = api!.createController({
      document,
      matchMedia: () => ({ matches: false }) as MediaQueryList,
      requestAnimationFrame: () => 1,
      now: () => 1000,
    });
    expect(controller.energy).toBe(0);
    expect(controller.pointer).toBeNull();
    controller.attach();
    controller.detach();
  });

  it("stays inert when window.Pinkie.splashImmersion is already owned", () => {
    const existing = Object.freeze({ owner: "legacy" });
    (window as unknown as { Pinkie?: Record<string, unknown> }).Pinkie = {
      splashImmersion: existing,
    };
    expect(installSplashImmersionBoot()).toBeNull();
    expect(
      (window as unknown as { Pinkie?: Record<string, unknown> }).Pinkie?.splashImmersion,
    ).toBe(existing);
  });

  it("returns null when no window is supplied", () => {
    expect(installSplashImmersionBoot(null)).toBeNull();
  });
});
