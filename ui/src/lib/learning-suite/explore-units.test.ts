// @vitest-environment node
import { describe, expect, it } from "vitest";
import { formatExploreUnit } from "./explore.ts";

describe("formatExploreUnit", () => {
  it("keeps the SI scale and sign from nano through giga", () => {
    expect(formatExploreUnit(1e-12, "F")).toBe("0.001 nF");
    expect(formatExploreUnit(47e-9, "F")).toBe("47 nF");
    expect(formatExploreUnit(4.7e-6, "F")).toBe("4.7 μF");
    expect(formatExploreUnit(-4.7e-6, "F")).toBe("−4.7 μF");
    expect(formatExploreUnit(4.7e-3, "A")).toBe("4.7 mA");
    expect(formatExploreUnit(1.23456789e6, "Hz")).toBe("1.23 MHz");
    expect(formatExploreUnit(1.23456789e9, "Hz")).toBe("1.23 GHz");
  });

  it("promotes a rounded reading before it would display 1000 Ω", () => {
    expect(formatExploreUnit(999.49, "Ω")).toBe("999 Ω");
    expect(formatExploreUnit(999.5, "Ω")).toBe("1 kΩ");
    expect(formatExploreUnit(-999.5, "Ω")).toBe("−1 kΩ");
    expect(formatExploreUnit(0.99949, "V")).toBe("999 mV");
    expect(formatExploreUnit(0.9995, "V")).toBe("1 V");
  });

  it("respects explicit precision and leaves special suffixes unscaled", () => {
    expect(formatExploreUnit(1.23456, "A", 5)).toBe("1.2346 A");
    expect(formatExploreUnit(47.125, "°")).toBe("47.1°");
    expect(formatExploreUnit(0.0025, "%")).toBe("0.0025 %");
    expect(formatExploreUnit(12345)).toBe("12300");
  });

  it("distinguishes zero, missing readings and signed infinities", () => {
    expect(formatExploreUnit(0, "V")).toBe("0 V");
    expect(formatExploreUnit(-0, "A")).toBe("0 A");
    expect(formatExploreUnit(Number.NaN, "Ω")).toBe("— Ω");
    expect(formatExploreUnit(Number.NEGATIVE_INFINITY, "V")).toBe("−∞ V");
    expect(formatExploreUnit(Number.POSITIVE_INFINITY, "A")).toBe("∞ A");
  });
});
