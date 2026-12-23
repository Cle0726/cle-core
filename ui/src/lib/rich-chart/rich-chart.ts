// Control UI rich-chart helpers: spec validation, Chart.js config, data table, and PNG export.
import { chartTableHeaders, type ChartTableHeader } from "./chart-table-headers.ts";

const CHART_TYPES = new Set(["bar", "line", "area", "pie", "doughnut", "radar", "polarArea"]);
const ROUND_TYPES = new Set(["pie", "doughnut", "polarArea"]);
const MAX_LABELS = 200;
const MAX_SERIES = 12;

export type ChartType = "bar" | "line" | "area" | "pie" | "doughnut" | "radar" | "polarArea";

export class RichChartError extends Error {
  readonly pkUser: string;

  constructor(why: string) {
    super(`chart: ${why}`);
    this.name = "RichChartError";
    this.pkUser = `图表格式有误：${why}下面是原文。`;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isUnknownArray(value: unknown): value is unknown[] {
  return Array.isArray(value);
}

function isChartType(value: string): value is ChartType {
  return (CHART_TYPES as ReadonlySet<string>).has(value);
}

function shortJson(value: unknown): string {
  const text = JSON.stringify(value) ?? String(value);
  return text.length > 24 ? `${text.slice(0, 23)}…` : text;
}

export interface ChartSeries {
  name: string;
  data: (number | null)[];
}

export interface ChartSpec {
  type: ChartType;
  series: ChartSeries[];
  labels: string[];
  title: string;
  unit: string;
  stacked: boolean;
  horizontal: boolean;
}

/** Validates and normalizes a raw chart spec. Throws RichChartError on any problem. */
export function normalize(spec: unknown): ChartSpec {
  if (!isRecord(spec)) {
    throw new RichChartError("内容不是一个 {…} 对象。");
  }
  const typeValue = spec.type === null || spec.type === undefined ? "bar" : String(spec.type);
  if (!isChartType(typeValue)) {
    throw new RichChartError(`不认识的类型「${typeValue}」。`);
  }

  const labelsValue = spec.labels;
  if (!isUnknownArray(labelsValue) || labelsValue.length === 0) {
    throw new RichChartError("没有 labels。");
  }
  if (labelsValue.length > MAX_LABELS) {
    throw new RichChartError(`labels 超过 ${MAX_LABELS} 个。`);
  }
  if (
    labelsValue.some((label) => label === null || label === undefined || typeof label === "object")
  ) {
    throw new RichChartError("labels 里只能写文字或数字。");
  }
  const labels = labelsValue.map((label) => String(label));

  const seriesValue = spec.series;
  const rawSeriesList: unknown[] | null = isUnknownArray(seriesValue)
    ? seriesValue
    : spec.data !== undefined
      ? [{ name: spec.name, data: spec.data }]
      : null;
  if (!rawSeriesList || rawSeriesList.length === 0) {
    throw new RichChartError("没有数据（series 或 data）。");
  }
  if (rawSeriesList.length > MAX_SERIES) {
    throw new RichChartError(`数据超过 ${MAX_SERIES} 组。`);
  }
  const seriesCount = rawSeriesList.length;

  const series: ChartSeries[] = rawSeriesList.map((rawItem, index) => {
    const which = seriesCount > 1 ? `第 ${index + 1} 组` : "这组";
    if (!isRecord(rawItem)) {
      throw new RichChartError(`${which}数据没有 data。`);
    }
    if (!isUnknownArray(rawItem.data)) {
      throw new RichChartError(`${which}数据没有 data。`);
    }
    if (rawItem.data.length !== labels.length) {
      throw new RichChartError(
        `${which}数据有 ${rawItem.data.length} 个数，labels 有 ${labels.length} 个。`,
      );
    }
    const data = rawItem.data.map((value) => {
      if (value === null) {
        return null;
      }
      if (typeof value === "number" && Number.isFinite(value)) {
        return value;
      }
      throw new RichChartError(`${which}数据里有不是数字的值 ${shortJson(value)}。`);
    });
    const name = rawItem.name === null || rawItem.name === undefined ? "" : String(rawItem.name);
    return { name, data };
  });

  if (!series.some((item) => item.data.some((value) => value !== null))) {
    throw new RichChartError("一个数都没有。");
  }
  if (ROUND_TYPES.has(typeValue)) {
    if (series.length !== 1) {
      throw new RichChartError("饼图、环形图只能有一组数据。");
    }
    const [onlySeries] = series;
    if (!onlySeries) {
      throw new RichChartError("饼图、环形图只能有一组数据。");
    }
    if (onlySeries.data.some((value) => value !== null && value < 0)) {
      throw new RichChartError("饼图、环形图里不能有负数。");
    }
  }

  return {
    type: typeValue,
    series,
    labels,
    title: spec.title === null || spec.title === undefined ? "" : String(spec.title),
    unit: spec.unit === null || spec.unit === undefined ? "" : String(spec.unit),
    stacked: Boolean(spec.stacked),
    horizontal: Boolean(spec.horizontal),
  };
}

/** Parses a JSON string into a normalized chart spec, with a friendly pkUser message on failure. */
export function parse(src: string): ChartSpec {
  let raw: unknown;
  try {
    raw = JSON.parse(src);
  } catch {
    throw new RichChartError("不是有效的 JSON（引号、逗号、括号要成对）。");
  }
  return normalize(raw);
}

export interface Palette {
  series: string[];
  ink: string;
  grid: string;
  edge: string;
  paper: string;
  title: string;
  font: string;
}

/** Reads --pk-chart-* custom properties off a node, with sane fallbacks. */
export function paletteOf(node: Element): Palette {
  const computed = getComputedStyle(node);
  const read = (name: string, fallback: string): string => {
    const value = computed.getPropertyValue(name).trim();
    return value === "" ? fallback : value;
  };
  return {
    series: [1, 2, 3, 4, 5, 6].map((index) => read(`--pk-chart-${index}`, "#2f7bff")),
    ink: read("--pk-chart-ink", "rgba(40,30,51,.68)"),
    grid: read("--pk-chart-grid", "rgba(40,30,51,.08)"),
    edge: read("--pk-chart-edge", "#fff"),
    paper: read("--pk-chart-paper", "#fff"),
    title: read("--pk-chart-title", "#2a2233"),
    font: read("--pk-chart-font", "sans-serif"),
  };
}

function alphaColor(color: string, alpha: string): string {
  return /^#[0-9a-f]{6}$/i.test(color) ? `${color}${alpha}` : color;
}

export interface ChartDataset {
  label: string;
  data: (number | null)[];
  backgroundColor: string | string[];
  borderColor?: string;
  borderWidth?: number;
  fill?: boolean;
  tension?: number;
  pointRadius?: number;
  borderRadius?: number;
  maxBarThickness?: number;
  spanGaps?: boolean;
}

/** Builds Chart.js datasets for a normalized spec. */
export function datasetsOf(spec: ChartSpec, pal: Palette): ChartDataset[] {
  const type = spec.type === "area" ? "line" : spec.type;
  const isArea = spec.type === "area";
  const isRound = ROUND_TYPES.has(type);
  return spec.series.map((series, index) => {
    const color = pal.series[index % pal.series.length];
    if (isRound) {
      return {
        label: series.name,
        data: series.data,
        backgroundColor: [...series.data.keys()].map(
          (slice) => pal.series[slice % pal.series.length],
        ),
        borderColor: pal.edge,
        borderWidth: 2,
      };
    }
    return {
      label: series.name,
      data: series.data,
      borderColor: color,
      backgroundColor:
        isArea || type === "radar"
          ? alphaColor(color, "33")
          : type === "line"
            ? color
            : alphaColor(color, "cc"),
      fill: isArea || type === "radar",
      tension: 0.32,
      borderWidth: type === "line" ? 2.2 : 0,
      pointRadius: type === "line" ? 2.5 : 3,
      borderRadius: type === "bar" ? 6 : 0,
      maxBarThickness: 42,
      spanGaps: false,
    };
  });
}

export type Fmt = (value: unknown) => string;

export interface TooltipContext {
  dataset?: { label?: string };
  label?: string;
  parsed: number | { x?: number; y?: number; r?: number };
}

export interface ChartOptions {
  responsive: boolean;
  maintainAspectRatio: boolean;
  animation: { duration: number };
  indexAxis: "x" | "y";
  plugins: {
    legend: { display: boolean; position: string; labels: Record<string, unknown> };
    tooltip: {
      titleFont: Record<string, unknown>;
      bodyFont: Record<string, unknown>;
      callbacks: { label: (context: TooltipContext) => string };
    };
  };
  scales: Record<string, unknown>;
}

/** Builds Chart.js options for a normalized spec. */
export function optionsOf(
  spec: ChartSpec,
  pal: Palette,
  fmt: Fmt,
  reducedMotion: boolean,
): ChartOptions {
  const type = spec.type === "area" ? "line" : spec.type;
  const isRound = ROUND_TYPES.has(type);
  const font = { family: pal.font };
  const numberTick = (value: unknown): string =>
    typeof value === "number" ? value.toLocaleString("zh-CN") : String(value);
  const unitTitle = { display: false };
  const valueOf = (context: TooltipContext): number | undefined => {
    const parsed = context.parsed;
    if (spec.horizontal) {
      return typeof parsed === "object" ? parsed.x : undefined;
    }
    if (typeof parsed === "number") {
      return parsed;
    }
    return parsed.y ?? parsed.r;
  };

  return {
    responsive: true,
    maintainAspectRatio: false,
    animation: { duration: reducedMotion ? 0 : 600 },
    indexAxis: spec.horizontal ? "y" : "x",
    plugins: {
      legend: {
        display: spec.series.length > 1 || isRound,
        position: "bottom",
        labels: {
          color: pal.ink,
          font,
          boxWidth: 5,
          boxHeight: 5,
          padding: 14,
          usePointStyle: true,
        },
      },
      tooltip: {
        titleFont: font,
        bodyFont: font,
        callbacks: {
          label: (context: TooltipContext): string => {
            const prefix = context.dataset?.label
              ? `${context.dataset.label}：`
              : isRound && context.label
                ? `${context.label}：`
                : "";
            return `${prefix}${fmt(valueOf(context))}`;
          },
        },
      },
    },
    scales: isRound
      ? {}
      : type === "radar"
        ? {
            r: {
              grid: { color: pal.grid },
              angleLines: { color: pal.grid },
              pointLabels: { color: pal.ink, font },
              ticks: { display: false },
            },
          }
        : {
            x: {
              stacked: spec.stacked,
              grid: { display: spec.horizontal, color: pal.grid },
              border: { display: !spec.horizontal },
              title: spec.horizontal ? unitTitle : { display: false },
              ticks: { color: pal.ink, font, ...(spec.horizontal ? { callback: numberTick } : {}) },
            },
            y: {
              stacked: spec.stacked,
              grid: { display: !spec.horizontal, color: pal.grid },
              border: { display: false },
              title: spec.horizontal ? { display: false } : unitTitle,
              ticks: { color: pal.ink, font, ...(spec.horizontal ? {} : { callback: numberTick }) },
            },
          },
  };
}

export type ElFactory = (tag: string, className?: string, text?: string) => HTMLElement;

/** Renders a data table (one header per series, one row per label) for the table-view toggle. */
export function tableOf(spec: ChartSpec, el: ElFactory): HTMLElement {
  const box = el("div", "pk-chart__grid");
  const table = el("table", "pk-chart__table");
  table.setAttribute("data-pk-nosort", "");
  const { columns, rows } = chartTableHeaders(spec);
  const header = ({ text, scope, name }: ChartTableHeader) => {
    const th = el("th", undefined, text);
    th.setAttribute("scope", scope);
    if (name) {
      th.setAttribute("aria-label", name);
    }
    return th;
  };
  const head = el("tr");
  head.append(...columns.map(header));
  const thead = el("thead");
  thead.append(head);

  const tbody = el("tbody");
  rows.forEach((label, row) => {
    const tr = el("tr");
    tr.append(header(label));
    for (const series of spec.series) {
      const value = series.data[row];
      const cell = el(
        "td",
        undefined,
        value === null || value === undefined ? "—" : value.toLocaleString("zh-CN"),
      );
      tr.append(cell);
    }
    tbody.append(tr);
  });

  table.append(thead, tbody);
  box.append(table);
  return box;
}

/** Builds a safe download file name from a chart title. */
export function fileName(title: string): string {
  const cleaned = title.replace(/[\\/:*?"<>|\r\n]+/g, " ").trim();
  return `${cleaned.slice(0, 40) || "图表"}.png`;
}

export interface CanvasContextLike {
  fillStyle: string;
  font: string;
  textBaseline: string;
  fillRect: (x: number, y: number, width: number, height: number) => void;
  fillText: (text: string, x: number, y: number, maxWidth?: number) => void;
  drawImage: (image: CanvasLike, dx: number, dy: number) => void;
  getImageData?: (sx: number, sy: number, sw: number, sh: number) => { data: Uint8ClampedArray };
}

export interface CanvasLike {
  width: number;
  height: number;
  getContext: (type: string) => CanvasContextLike;
  toBlob?: (callback: (blob: Blob | null) => void, type?: string) => void;
  toDataURL?: (type?: string) => string;
}

export interface ChartLike {
  canvas: CanvasLike;
  currentDevicePixelRatio?: number;
}

/** Pads the chart canvas onto an opaque background with an optional title band. */
export function composeImage(
  chart: ChartLike,
  title: string,
  pal: Palette,
  createCanvas: () => CanvasLike,
  dpr: number,
): CanvasLike {
  const src = chart.canvas;
  const pad = Math.round(20 * dpr);
  const size = Math.round(15 * dpr);
  const head = title ? Math.round(size * 1.6 + 8 * dpr) : 0;
  const out = createCanvas();
  out.width = src.width + pad * 2;
  out.height = src.height + pad * 2 + head;
  const context = out.getContext("2d");
  context.fillStyle = pal.paper;
  context.fillRect(0, 0, out.width, out.height);
  if (title) {
    context.fillStyle = pal.title;
    context.font = `600 ${size}px ${pal.font}`;
    context.textBaseline = "top";
    context.fillText(title, pad, pad, src.width);
  }
  context.drawImage(src, pad, pad + head);
  return out;
}

function crcTableOf(): Uint32Array {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
}

function be32(value: number): number[] {
  return [(value >>> 24) & 255, (value >>> 16) & 255, (value >>> 8) & 255, value & 255];
}

function pngChunk(type: string, data: Uint8Array): Uint8Array<ArrayBuffer>[] {
  const body = new Uint8Array(4 + data.length);
  for (let i = 0; i < 4; i++) {
    body[i] = type.charCodeAt(i);
  }
  body.set(data, 4);
  const table = crcTableOf();
  let crc = ~0;
  for (const byte of body) {
    crc = table[(crc ^ byte) & 255] ^ (crc >>> 8);
  }
  return [new Uint8Array(be32(data.length)), body, new Uint8Array(be32(~crc >>> 0))];
}

/** Packs raw canvas pixel data into an uncompressed (stored-deflate) PNG blob. */
export function pngFromPixels(canvas: CanvasLike): Blob {
  const width = canvas.width;
  const height = canvas.height;
  const context = canvas.getContext("2d");
  const data = context.getImageData
    ? context.getImageData(0, 0, width, height).data
    : new Uint8ClampedArray(width * height * 4);
  const stride = width * 4 + 1;
  const raw = new Uint8Array(stride * height);
  for (let y = 0; y < height; y++) {
    raw.set(data.subarray(y * width * 4, (y + 1) * width * 4), y * stride + 1);
  }

  const blockCount = Math.max(1, Math.ceil(raw.length / 65535));
  const deflated = new Uint8Array(2 + raw.length + blockCount * 5 + 4);
  deflated.set([0x78, 0x01]);
  let at = 2;
  let a = 1;
  let b = 0;
  for (let i = 0; i < blockCount; i++) {
    const part = raw.subarray(i * 65535, (i + 1) * 65535);
    const n = part.length;
    deflated.set([i === blockCount - 1 ? 1 : 0, n & 255, n >>> 8, ~n & 255, (~n >>> 8) & 255], at);
    deflated.set(part, at + 5);
    at += 5 + n;
  }
  for (const byte of raw) {
    a = (a + byte) % 65521;
    b = (b + a) % 65521;
  }
  deflated.set(be32(((b << 16) | a) >>> 0), at);

  const signature = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = new Uint8Array([...be32(width), ...be32(height), 8, 6, 0, 0, 0]);
  const parts = [
    signature,
    ...pngChunk("IHDR", ihdr),
    ...pngChunk("IDAT", deflated),
    ...pngChunk("IEND", new Uint8Array()),
  ];
  return new Blob(parts, { type: "image/png" });
}

function pngViaDataUrl(canvas: CanvasLike): Blob {
  const toDataURL = canvas.toDataURL;
  if (!toDataURL) {
    throw new Error("toDataURL 不可用。");
  }
  const url = toDataURL.call(canvas, "image/png");
  const comma = url.indexOf(",");
  if (!url.startsWith("data:image/png") || comma < 0 || comma === url.length - 1) {
    throw new Error("toDataURL 格式有误。");
  }
  const binary = atob(url.slice(comma + 1));
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new Blob([bytes], { type: "image/png" });
}

/** Encodes a canvas as a PNG blob: toBlob, then toDataURL, then raw pixel packing. */
export function pngOf(canvas: CanvasLike): Promise<Blob> {
  return new Promise((resolve, reject) => {
    const fallback = (): void => {
      try {
        resolve(pngViaDataUrl(canvas));
      } catch {
        try {
          resolve(pngFromPixels(canvas));
        } catch (error) {
          reject(error);
        }
      }
    };
    const toBlob = canvas.toBlob;
    if (!toBlob) {
      fallback();
      return;
    }
    try {
      toBlob.call(
        canvas,
        (blob) => {
          if (blob && blob.size) {
            resolve(blob);
          } else {
            fallback();
          }
        },
        "image/png",
      );
    } catch {
      fallback();
    }
  });
}

export interface CopyImageDeps {
  createCanvas: () => CanvasLike;
  clipboardWrite: (items: unknown[]) => Promise<void>;
  createClipboardItem: (blob: Blob) => unknown;
  saveFile: (blob: Blob, title: string) => void;
}

/** Copies the composed chart image to the clipboard, falling back to saving a file. */
export async function copyImage(
  chart: ChartLike,
  spec: ChartSpec,
  pal: Palette,
  deps: CopyImageDeps,
): Promise<"copied" | "saved"> {
  const dpr = chart.currentDevicePixelRatio ?? 1;
  const title = [spec.title, spec.unit ? `（单位：${spec.unit}）` : ""].filter(Boolean).join("");
  const out = composeImage(chart, title, pal, deps.createCanvas, dpr);
  const blob = await pngOf(out);
  try {
    await deps.clipboardWrite([deps.createClipboardItem(blob)]);
    return "copied";
  } catch {
    deps.saveFile(blob, spec.title);
    return "saved";
  }
}
