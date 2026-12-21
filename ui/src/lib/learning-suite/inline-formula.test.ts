import { describe, expect, it } from "vitest";
import { formatPlotFormula, formatTerms } from "./inline-formula.ts";

describe("formatPlotFormula", () => {
  it("simplifies the quadratic from the review (1x² + -1x + -2)", () => {
    expect(formatPlotFormula("quadratic", { a: 1, b: -1, c: -2 })).toBe("f(x) = x² − x − 2");
  });

  it("keeps non-unit coefficients and drops zero terms", () => {
    expect(formatPlotFormula("quadratic", { a: 2, b: 0, c: 3.5 })).toBe("f(x) = 2x² + 3.5");
    expect(formatPlotFormula("quadratic", { a: -1, b: 0.5, c: 0 })).toBe("f(x) = −x² + 0.5x");
    expect(formatPlotFormula("quadratic", { a: 0, b: 0, c: 0 })).toBe("f(x) = 0");
  });

  it("formats linear and sine families the same way", () => {
    expect(formatPlotFormula("linear", { a: 1, b: -3 })).toBe("f(x) = x − 3");
    expect(formatPlotFormula("linear", { a: 0, b: -3 })).toBe("f(x) = −3");
    expect(formatPlotFormula("sine", { a: 1, b: 2, c: -1 })).toBe("f(x) = sin(2x − 1)");
    expect(formatPlotFormula("sine", { a: -2.5, b: 1, c: 0 })).toBe("f(x) = −2.5 sin(x)");
  });

  it("rounds to 4 significant digits before deciding a coefficient is 1 or 0", () => {
    expect(
      formatTerms([
        [1.00001, "x"],
        [-0.00001, ""],
      ]),
    ).toBe("x − 0.00001");
    expect(
      formatTerms([
        [0.99999, "x"],
        [1 / 3, ""],
      ]),
    ).toBe("x + 0.3333");
  });

  it("handles zero amplitudes, constant terms and rounded unit coefficients", () => {
    expect(formatPlotFormula("sine", { a: -0, b: 2, c: 3 })).toBe("f(x) = 0");
    expect(formatPlotFormula("sine", { a: 0.99999, b: -1, c: 2 })).toBe("f(x) = sin(−x + 2)");
    expect(formatPlotFormula("sine", { a: 2, b: 0, c: -1 })).toBe("f(x) = 2 sin(−1)");
    expect(formatPlotFormula("linear", { a: 0, b: -1 })).toBe("f(x) = −1");
    expect(formatPlotFormula("quadratic", { a: 0.99999, b: 1 / 3, c: 0 })).toBe(
      "f(x) = x² + 0.3333x",
    );
  });
});
