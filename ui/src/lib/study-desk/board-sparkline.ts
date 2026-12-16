const SVG_NS = "http://www.w3.org/2000/svg";

// Follow the plotted line (SVG y grows downwards), not any underlying dates or counts.
function describeShape(points: readonly [number, number][]): string {
  let direction = 0;
  let turns = 0;
  for (let i = 1; i < points.length; i++) {
    const delta = points[i - 1][1] - points[i][1];
    if (!Number.isFinite(delta)) {
      return "";
    }
    // Flat runs and floating-point noise in the 26-unit viewBox are not turns.
    if (Math.abs(delta) < 1e-9) {
      continue;
    }
    const step = Math.sign(delta);
    if (direction && direction !== step) {
      turns++;
    }
    direction = step;
  }
  if (turns > 1) {
    return "多次起伏";
  }
  if (turns === 1) {
    return direction > 0 ? "先降后升" : "先升后降";
  }
  return direction > 0 ? "上升" : direction < 0 ? "下降" : "持平";
}

export function drawBoardSparkline(
  data: readonly number[],
  doc: Document,
  label?: string,
): SVGSVGElement {
  const svg = (tag: string, attrs: Record<string, string | number> = {}): SVGElement => {
    const node = doc.createElementNS(SVG_NS, tag);
    for (const [k, v] of Object.entries(attrs)) {
      node.setAttribute(k, String(v));
    }
    return node;
  };
  const graph = svg("svg", {
    viewBox: "0 0 100 26",
    preserveAspectRatio: "none",
    "aria-hidden": "true",
  }) as SVGSVGElement;
  if (!data.length) {
    return graph;
  }
  const min = Math.min(...data);
  const max = Math.max(...data);
  const points: Array<[number, number]> = data.map((v, i) => [
    data.length === 1 ? 100 : (i / (data.length - 1)) * 100,
    24 - ((v - min) / (max - min || 1)) * 20,
  ]);
  const metric = label?.trim();
  const shape = metric && points.length > 1 ? describeShape(points) : "";
  if (shape) {
    graph.removeAttribute("aria-hidden");
    graph.setAttribute("role", "img");
    graph.setAttribute("aria-label", `${metric}走势：${shape}`);
  }
  graph.append(
    svg("path", {
      d: points.map(([x, y], i) => `${i ? "L" : "M"}${x} ${y}`).join(" "),
      fill: "none",
      stroke: "var(--ink-3)",
      "stroke-width": 1.4,
      "vector-effect": "non-scaling-stroke",
    }),
    svg("circle", {
      cx: points[points.length - 1][0],
      cy: points[points.length - 1][1],
      r: 2.6,
      fill: "var(--pink)",
    }),
  );
  return graph;
}
