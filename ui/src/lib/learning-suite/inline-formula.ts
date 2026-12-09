/**
 * Human-readable formulas for the inline function_plot card.
 *
 * Coefficients are rounded to 4 significant digits, zero terms are dropped, a unit
 * coefficient on a variable term is omitted (1x² → x², −1x → −x) and signs are merged
 * into the joiner with a real minus sign (+ -1x → − x).
 */

const MINUS = "−";

export type PlotFamily = "linear" | "quadratic" | "sine" | string;

function pretty(value: number): string {
  return Number(value.toPrecision(4)).toString();
}

/** Joins `coef·unit` terms into a simplified polynomial; all-zero input reads "0". */
export function formatTerms(terms: ReadonlyArray<readonly [number, string]>): string {
  let out = "";
  for (const [coef, unit] of terms) {
    const magnitude = pretty(Math.abs(coef));
    if (magnitude === "0") {
      continue;
    }
    const body = unit && magnitude === "1" ? unit : `${magnitude}${unit}`;
    const negative = coef < 0;
    if (out === "") {
      out = negative ? `${MINUS}${body}` : body;
    } else {
      out += `${negative ? ` ${MINUS} ` : " + "}${body}`;
    }
  }
  return out || "0";
}

export function formatPlotFormula(
  family: PlotFamily,
  { a = 1, b = 0, c = 0 }: { a?: number; b?: number; c?: number },
): string {
  if (family === "linear") {
    return `f(x) = ${formatTerms([
      [a, "x"],
      [b, ""],
    ])}`;
  }
  if (family === "sine") {
    const inner = formatTerms([
      [b, "x"],
      [c, ""],
    ]);
    const magnitude = pretty(Math.abs(a));
    if (magnitude === "0") {
      return "f(x) = 0";
    }
    const sign = a < 0 ? MINUS : "";
    const amp = magnitude === "1" ? "" : `${magnitude} `;
    return `f(x) = ${sign}${amp}sin(${inner})`;
  }
  return `f(x) = ${formatTerms([
    [a, "x²"],
    [b, "x"],
    [c, ""],
  ])}`;
}
