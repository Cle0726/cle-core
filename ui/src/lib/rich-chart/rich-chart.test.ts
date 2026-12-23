// Control UI tests cover the rich-chart spec/config/table/export helpers.
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  type CanvasLike,
  composeImage,
  copyImage,
  datasetsOf,
  type ElFactory,
  fileName,
  normalize,
  optionsOf,
  paletteOf,
  parse,
  pngFromPixels,
  pngOf,
  RichChartError,
  tableOf,
} from "./rich-chart.ts";

const cssUrl = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../styles/boot/814-rich-chart.css",
);

describe("rich-chart.css hygiene", () => {
  it("has zero !important and zero light-dark(", () => {
    const text = readFileSync(cssUrl, "utf8");
    expect(text).not.toContain("!important");
    expect(text).not.toContain("light-dark(");
  });
});

describe("normalize", () => {
  it("defaults to bar type and accepts a bare data shorthand", () => {
    const spec = normalize({ labels: ["A", "B"], data: [1, 2] });
    expect(spec.type).toBe("bar");
    expect(spec.series).toEqual([{ name: "", data: [1, 2] }]);
  });

  it("rejects a non-object spec", () => {
    expect(() => normalize(null)).toThrow(RichChartError);
    expect(() => normalize([1, 2])).toThrow(RichChartError);
  });

  it("rejects an unknown chart type", () => {
    expect(() => normalize({ type: "bubble", labels: ["A"], data: [1] })).toThrow(/不认识的类型/);
  });

  it("rejects missing or oversized labels", () => {
    expect(() => normalize({ data: [1] })).toThrow(/没有 labels/);
    const tooMany = Array.from({ length: 201 }, (_, i) => String(i));
    expect(() => normalize({ labels: tooMany, data: tooMany.map(() => 1) })).toThrow(/超过 200 个/);
  });

  it("rejects a series/labels length mismatch", () => {
    expect(() => normalize({ labels: ["A", "B"], data: [1] })).toThrow(/labels 有 2 个/);
  });

  it("rejects non-numeric data values", () => {
    expect(() => normalize({ labels: ["A"], data: ["x"] })).toThrow(/不是数字的值/);
  });

  it("rejects an all-null series", () => {
    expect(() => normalize({ labels: ["A", "B"], data: [null, null] })).toThrow(/一个数都没有/);
  });

  it("requires exactly one series for pie/doughnut and rejects negatives", () => {
    expect(() =>
      normalize({ type: "pie", labels: ["A"], series: [{ data: [1] }, { data: [2] }] }),
    ).toThrow(/只能有一组数据/);
    expect(() => normalize({ type: "doughnut", labels: ["A"], data: [-1] })).toThrow(/不能有负数/);
  });

  it("accepts a multi-series spec and stringifies labels/title/unit", () => {
    const spec = normalize({
      type: "line",
      title: 42,
      unit: 7,
      labels: [1, 2],
      series: [
        { name: "a", data: [1, 2] },
        { name: "b", data: [3, 4] },
      ],
      stacked: true,
    });
    expect(spec.labels).toEqual(["1", "2"]);
    expect(spec.title).toBe("42");
    expect(spec.unit).toBe("7");
    expect(spec.stacked).toBe(true);
    expect(spec.series).toHaveLength(2);
  });
});

describe("parse", () => {
  it("rejects invalid JSON with a friendly pkUser message", () => {
    expect(() => parse("{not json")).toThrow(RichChartError);
    try {
      parse("{not json");
    } catch (error) {
      expect((error as RichChartError).pkUser).toContain("图表格式有误");
    }
  });

  it("parses valid JSON into a normalized spec", () => {
    const spec = parse('{"labels":["A"],"data":[5]}');
    expect(spec.series[0].data).toEqual([5]);
  });
});

describe("paletteOf", () => {
  it("reads --pk-chart-* custom properties with fallbacks", () => {
    const node = document.createElement("div");
    node.style.setProperty("--pk-chart-1", "#111111");
    node.style.setProperty("--pk-chart-ink", "rgba(1,2,3,.5)");
    document.body.append(node);
    const pal = paletteOf(node);
    expect(pal.series[0]).toBe("#111111");
    expect(pal.ink).toBe("rgba(1,2,3,.5)");
    expect(pal.paper).toBe("#fff");
    node.remove();
  });
});

describe("datasetsOf", () => {
  it("builds round-chart datasets with a per-slice palette", () => {
    const spec = normalize({ type: "pie", labels: ["A", "B"], data: [1, 2] });
    const pal = paletteOf(document.createElement("div"));
    const [dataset] = datasetsOf(spec, pal);
    expect(dataset?.backgroundColor).toEqual([pal.series[0], pal.series[1]]);
  });

  it("builds area datasets with a translucent fill", () => {
    const spec = normalize({ type: "area", labels: ["A"], data: [1] });
    const pal = paletteOf(document.createElement("div"));
    const [dataset] = datasetsOf(spec, pal);
    expect(dataset?.fill).toBe(true);
    expect(dataset?.backgroundColor).toBe(`${pal.series[0]}33`);
  });
});

describe("optionsOf", () => {
  it("hides the legend for a single bar series and disables animation under reduced motion", () => {
    const spec = normalize({ labels: ["A"], data: [1] });
    const pal = paletteOf(document.createElement("div"));
    const options = optionsOf(spec, pal, String, true);
    expect((options.animation as { duration: number }).duration).toBe(0);
    const plugins = options.plugins as { legend: { display: boolean } };
    expect(plugins.legend.display).toBe(false);
  });

  it("switches the index axis for a horizontal chart", () => {
    const spec = normalize({ labels: ["A"], data: [1], horizontal: true });
    const pal = paletteOf(document.createElement("div"));
    const options = optionsOf(spec, pal, String, false);
    expect(options.indexAxis).toBe("y");
  });

  it("uses a radial scale for radar charts", () => {
    const spec = normalize({ type: "radar", labels: ["A", "B"], data: [1, 2] });
    const pal = paletteOf(document.createElement("div"));
    const options = optionsOf(spec, pal, String, false);
    expect(Object.keys(options.scales as Record<string, unknown>)).toEqual(["r"]);
  });
});

function makeEl(): ElFactory {
  return (tag, className, text) => {
    const node = document.createElement(tag);
    if (className) {
      node.className = className;
    }
    if (text !== undefined) {
      node.textContent = text;
    }
    return node;
  };
}

describe("tableOf", () => {
  it("renders a header row per series and a data row per label", () => {
    const spec = normalize({ labels: ["Aug", "Sep"], series: [{ name: "Eat", data: [1, null] }] });
    const grid = tableOf(spec, makeEl());
    const headers = grid.querySelectorAll("thead th");
    expect(headers).toHaveLength(2);
    expect(headers[1]?.textContent).toBe("Eat");
    const cells = grid.querySelectorAll("tbody td");
    expect(cells[0]?.textContent).toBe("1");
    expect(cells[1]?.textContent).toBe("—");
  });

  it("disambiguates only repeated, missing and whitespace-equivalent headers on each axis", () => {
    const spec = normalize({
      labels: ["春  季", "春 季", "  ", "秋"],
      unit: "份",
      series: [
        { data: [1, 2, null, 4] },
        { name: "数值", data: [5, 6, 0, -7] },
        { name: "秋", data: [8, 9, 10, 11] },
      ],
    });
    const grid = tableOf(spec, makeEl());
    const headers = (scope: string) => [...grid.querySelectorAll(`th[scope="${scope}"]`)];
    const labels = (scope: string) => headers(scope).map((th) => th.getAttribute("aria-label"));
    expect(labels("col")).toEqual([null, "数值（份）（第 1 组）", "数值（份）（第 2 组）", null]);
    expect(labels("row")).toEqual(["春 季（第 1 行）", "春 季（第 2 行）", "第 3 行", null]);
    expect(headers("row").map((th) => th.textContent)).toEqual(spec.labels);
    expect(headers("col").map((th) => th.textContent)).toEqual([
      "名称",
      "数值（份）",
      "数值（份）",
      "秋（份）",
    ]);
    expect(
      [...grid.querySelectorAll("tbody tr:nth-child(3) td")].map((td) => td.textContent),
    ).toEqual(["—", "0", "10"]);
  });

  it("keeps a unique header even when its text coincides with a fallback or the corner", () => {
    const spec = normalize({
      labels: ["", "第 1 行", "甲", "甲", "甲（第 3 行）"],
      name: "名称",
      data: [1, 2, 3, 4, 5],
    });
    const grid = tableOf(spec, makeEl());
    const rows = [...grid.querySelectorAll("tbody th")];
    const names = rows.map((th) => th.getAttribute("aria-label") ?? th.textContent);
    expect(names.every((name) => name?.trim())).toBe(true);
    expect(new Set(names).size).toBe(rows.length);
    expect(rows[1]?.hasAttribute("aria-label")).toBe(false);
    expect(rows[4]?.hasAttribute("aria-label")).toBe(false);
    expect(grid.querySelector("thead th:first-child")?.hasAttribute("aria-label")).toBe(false);
    expect(grid.querySelector("thead th:last-child")?.getAttribute("aria-label")).toBe(
      "名称（第 1 组）",
    );
  });

  it("names a whitespace-only series without losing its unit or changing the table and cells", () => {
    const grid = tableOf(normalize({ labels: ["甲"], name: "  ", unit: "%", data: [0] }), makeEl());
    const header = grid.querySelector("thead th:last-child");
    expect(header?.getAttribute("aria-label")).toContain("（%）");
    expect(header?.getAttribute("aria-label")).toContain("第 1 组");
    expect(header?.textContent).toBe("  （%）");
    expect(grid.querySelector("table")?.hasAttribute("data-pk-nosort")).toBe(true);
    expect(grid.querySelector("table")?.hasAttribute("aria-label")).toBe(false);
    expect(grid.querySelector("td")?.textContent).toBe("0");
    expect(grid.querySelector("td")?.hasAttribute("aria-label")).toBe(false);
  });

  it("leaves unique labels, the single-series fallback and literal text alone", () => {
    const grid = tableOf(normalize({ labels: ["<b>甲</b>", "0"], data: [0, null] }), makeEl());
    expect(grid.querySelector("thead th:last-child")?.textContent).toBe("数值");
    expect(grid.querySelector("tbody th")?.textContent).toBe("<b>甲</b>");
    expect(grid.querySelector("th[aria-label], th b, button, [tabindex]")).toBeNull();
  });
});

describe("fileName", () => {
  it("strips forbidden characters and caps the length", () => {
    expect(fileName('a/b:c*d?e"f<g>h|i')).toBe("a b c d e f g h i.png");
  });

  it("falls back to a default name when the title is empty", () => {
    expect(fileName("   ")).toBe("图表.png");
  });
});

function makeFakeCanvas(
  overrides: Partial<CanvasLike> = {},
  imageData?: Uint8ClampedArray,
): CanvasLike {
  const context = {
    fillStyle: "",
    font: "",
    textBaseline: "",
    fillRect: () => {},
    fillText: () => {},
    drawImage: () => {},
    ...(imageData ? { getImageData: () => ({ data: imageData }) } : {}),
  };
  return { width: 10, height: 10, getContext: () => context, ...overrides };
}

describe("composeImage", () => {
  it("pads the source canvas and reserves a title band", () => {
    const chart = { canvas: makeFakeCanvas({ width: 100, height: 50 }) };
    const pal = paletteOf(document.createElement("div"));
    const out = composeImage(chart, "Title", pal, () => makeFakeCanvas(), 1);
    expect(out.width).toBe(140);
    expect(out.height).toBeGreaterThan(90);
  });
});

describe("pngFromPixels / pngOf", () => {
  it("packs raw pixel data into a PNG blob", () => {
    const canvas = makeFakeCanvas({ width: 2, height: 2 }, new Uint8ClampedArray(16).fill(255));
    const blob = pngFromPixels(canvas);
    expect(blob.type).toBe("image/png");
    expect(blob.size).toBeGreaterThan(8);
  });

  it("preserves the DOM canvas receiver when encoding or falling back to a data URL", async () => {
    const encoded = new Blob([new Uint8Array([1, 2, 3])], { type: "image/png" });
    const direct = makeFakeCanvas({
      toBlob(cb) {
        if (this !== direct) {
          throw new TypeError("Illegal invocation");
        }
        cb(encoded);
      },
    });
    expect(await pngOf(direct)).toBe(encoded);

    const fallback = makeFakeCanvas({
      toBlob(cb) {
        cb(null);
      },
      toDataURL() {
        if (this !== fallback) {
          throw new TypeError("Illegal invocation");
        }
        return "data:image/png;base64,AQID";
      },
    });
    expect((await pngOf(fallback)).size).toBe(3);
  });

  it("falls back from toBlob to pixel packing", async () => {
    const canvas = makeFakeCanvas(
      { width: 2, height: 2, toBlob: (cb) => cb(null) },
      new Uint8ClampedArray(16).fill(10),
    );
    const blob = await pngOf(canvas);
    expect(blob.type).toBe("image/png");
  });
});

describe("copyImage", () => {
  it("copies to the clipboard when available", async () => {
    const chart = { canvas: makeFakeCanvas() };
    const pal = paletteOf(document.createElement("div"));
    const spec = normalize({ title: "T", labels: ["A"], data: [1] });
    const result = await copyImage(chart, spec, pal, {
      createCanvas: () => makeFakeCanvas(),
      clipboardWrite: async () => {},
      createClipboardItem: (blob) => blob,
      saveFile: () => {},
    });
    expect(result).toBe("copied");
  });

  it("falls back to saving a file when the clipboard is unavailable or rejects", async () => {
    const chart = { canvas: makeFakeCanvas() };
    const pal = paletteOf(document.createElement("div"));
    const spec = normalize({ title: "T", labels: ["A"], data: [1] });
    let saved = false;
    const result = await copyImage(chart, spec, pal, {
      createCanvas: () => makeFakeCanvas(),
      clipboardWrite: async () => {
        throw new Error("denied");
      },
      createClipboardItem: (blob) => blob,
      saveFile: () => {
        saved = true;
      },
    });
    expect(result).toBe("saved");
    expect(saved).toBe(true);
  });
});
