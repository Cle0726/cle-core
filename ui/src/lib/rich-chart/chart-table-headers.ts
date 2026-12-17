import type { ChartSpec } from "./rich-chart.ts";

export type ChartTableHeader = {
  text: string;
  scope: "row" | "col";
  name?: string;
};

function axisHeaders(
  labels: readonly string[],
  scope: ChartTableHeader["scope"],
  unit = "",
): ChartTableHeader[] {
  // Compare the rendered words (including the unit), without rewriting the visible cells.
  const counts = new Map<string, number>();
  const entries = labels.map((label, index) => {
    const corner = scope === "col" && index === 0;
    const text = corner ? label : label + unit;
    const key = text.trim().replace(/\s+/g, " ");
    counts.set(key, (counts.get(key) ?? 0) + 1);
    return { text, key, corner, blank: !label.trim() };
  });
  return entries.map(({ text, key, corner, blank }, index) => {
    if (corner || (!blank && counts.get(key) === 1)) {
      return { text, scope };
    }
    // The fixed corner is not a series. Only disambiguate within the same axis.
    const position = scope === "row" ? `第 ${index + 1} 行` : `第 ${index} 组`;
    const prefix = blank && scope === "col" ? `数值${unit}` : key;
    const base = prefix ? `${prefix}（${position}）` : position;
    let name = base;
    // A real, unique label can itself be e.g. "第 1 行". Keep it intact.
    for (let variant = 1; counts.has(name); variant += 1) {
      name = `${base}（表头 ${variant}）`;
    }
    return { text, scope, name };
  });
}

export function chartTableHeaders(spec: Pick<ChartSpec, "labels" | "series" | "unit">) {
  const columns = ["名称", ...spec.series.map((series) => series.name || "数值")];
  return {
    columns: axisHeaders(columns, "col", spec.unit ? `（${spec.unit}）` : ""),
    rows: axisHeaders(spec.labels, "row"),
  };
}
