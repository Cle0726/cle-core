// K6-19d pure rules tests (red -> green).
import { describe, expect, it } from "vitest";
import {
  MERMAID_MAX_SCALE,
  MERMAID_WIDE_RATIO,
  RICH_PALETTE,
  isDisplayMath,
  katexOptions,
  mermaidFit,
  mermaidInitOptions,
  mermaidThemeVariables,
} from "./rich-math.ts";

describe("mermaidThemeVariables", () => {
  it("keeps the injected day palette and scale colors", () => {
    const day = mermaidThemeVariables("day");
    expect(day.darkMode).toBe(false);
    expect(day.primaryColor).toBe("#eef4ff");
    expect(day.primaryBorderColor).toBe("#2f7bff");
    expect(day.cScale0).toBe(RICH_PALETTE.day[0]);
    expect(day.cScale5).toBe(RICH_PALETTE.day[5]);
    expect(day.cScale6).toBe(RICH_PALETTE.day[0]);
    expect(day.cScaleLabel0).toBe("#ffffff");
  });

  it("keeps the injected night palette and text colors", () => {
    const night = mermaidThemeVariables("night");
    expect(night.darkMode).toBe(true);
    expect(night.primaryColor).toBe("#1f2540");
    expect(night.cScale11).toBe(RICH_PALETTE.night[5]);
    expect(night.cScaleLabel11).toBe("#0f1424");
  });
});

describe("mermaidInitOptions", () => {
  it("matches the injected strict/base configuration", () => {
    const options = mermaidInitOptions("day");
    expect(options.startOnLoad).toBe(false);
    expect(options.securityLevel).toBe("strict");
    expect(options.theme).toBe("base");
    expect(options.flowchart).toEqual({ curve: "basis", padding: 12 });
    expect(options.mindmap).toEqual({ padding: 14 });
    const vars = options.themeVariables as Record<string, unknown>;
    expect(vars.fontFamily).toBe('-apple-system, "PingFang SC", sans-serif');
    expect(vars.fontSize).toBe("14px");
  });
});

describe("mermaidFit", () => {
  it("does not resize a diagram that fits", () => {
    expect(mermaidFit(400, 400)).toEqual({ wide: false, width: 0 });
    expect(mermaidFit(500, 400)).toEqual({ wide: false, width: 0 });
  });

  it("widens a diagram wider than 1.25x the bubble, capped at 2.2x", () => {
    expect(MERMAID_WIDE_RATIO).toBe(1.25);
    expect(MERMAID_MAX_SCALE).toBe(2.2);
    expect(mermaidFit(1000, 400)).toEqual({ wide: true, width: 880 });
    expect(mermaidFit(2000, 400)).toEqual({ wide: true, width: 880 });
  });

  it("returns no-op for invalid dimensions", () => {
    expect(mermaidFit(0, 400)).toEqual({ wide: false, width: 0 });
    expect(mermaidFit(400, 0)).toEqual({ wide: false, width: 0 });
  });
});

describe("math rules", () => {
  it("detects both display-mode classes", () => {
    expect(isDisplayMath(["pk-math", "pk-math--block"])).toBe(true);
    expect(isDisplayMath(["pk-math", "pk-math--display"])).toBe(true);
    expect(isDisplayMath(["pk-math"])).toBe(false);
  });

  it("keeps KaTeX options safe (no trust, no throw)", () => {
    expect(katexOptions(true)).toEqual({
      displayMode: true,
      throwOnError: false,
      strict: "ignore",
      trust: false,
      output: "htmlAndMathml",
    });
    expect(katexOptions(false).displayMode).toBe(false);
  });
});
