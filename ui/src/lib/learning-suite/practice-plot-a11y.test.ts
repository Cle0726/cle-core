/* @vitest-environment jsdom */
import { describe, expect, it } from "vitest";
import { plotPracticeSamplesSvg } from "./practice.ts";

const axes = "RC充电曲线，横轴时间、纵轴电容电压";

function plot(voltages: readonly number[], times?: readonly number[]) {
  return plotPracticeSamplesSvg(voltages.map((y, index) => ({ x: times?.[index] ?? index, y })));
}

describe("practice RC waveform accessible name", () => {
  it.each([
    { volts: [0, 3.16, 4.32, 4.75], trend: "上升" },
    { volts: [0, -1, -1, -3], trend: "下降" },
    { volts: [2, 2, 2], trend: "水平" },
    { volts: [0, 4.75, 2, 4.75], trend: "有升有降" },
    { volts: [0, -2, 0], trend: "有升有降" },
    { volts: [0, Number.MIN_VALUE], trend: "水平" },
  ])("describes the drawn line, not just its endpoints: $volts", ({ volts, trend }) => {
    const { svg } = plot(volts);
    expect(svg.getAttribute("role")).toBe("img");
    expect(svg.getAttribute("aria-label")).toBe(`${axes}，走势：${trend}`);
    expect(svg.hasAttribute("tabindex")).toBe(false);
  });

  it("distinguishes opposite directions while keeping the same range and path coordinates", () => {
    const rising = plot([0, 5]);
    const falling = plot([0, -5]);
    expect(rising.caption).toBe("0 – 1.000秒 · 电压范围±5.000V");
    expect(falling.caption).toBe(rising.caption);
    expect(rising.svg.querySelector("path")?.getAttribute("d")).toBe("M30,75 L380,15");
    expect(falling.svg.querySelector("path")?.getAttribute("d")).toBe("M30,75 L380,135");
    expect(rising.svg.getAttribute("aria-label")).toBe(`${axes}，走势：上升`);
    expect(falling.svg.getAttribute("aria-label")).toBe(`${axes}，走势：下降`);
  });

  it("does not invent a trend across missing points", () => {
    const samples = [{ x: 0, y: 0 }];
    samples[2] = { x: 2, y: 1 };
    expect(plotPracticeSamplesSvg(samples).svg.getAttribute("aria-label")).toBe(axes);
  });

  it.each([
    { volts: [], times: [] },
    { volts: [2], times: [1] },
    { volts: [0, 2], times: [1, 1] },
    { volts: [1, 0], times: [-1, 1] },
    { volts: [0, 1, 2], times: [0, 2, 1] },
    { volts: [0, 1, 2], times: [0, Number.MIN_VALUE, 1] },
    { volts: [0, 4], times: [0, Number.POSITIVE_INFINITY] },
    { volts: [0, 2, Number.NaN], times: [0, 1, 2] },
    { volts: [0, Number.NEGATIVE_INFINITY], times: [0, 1] },
  ])(
    "keeps only the original axes when the trace is uncertain: $times / $volts",
    ({ volts, times }) => {
      expect(plot(volts, times).svg.getAttribute("aria-label")).toBe(axes);
    },
  );
});
