import type { DomWatchApi } from "../dom-watch/dom-watch-boot.ts";
import { activeChartDocuments, OWNED_CHART_ATTR } from "./native-chart-owner.ts";
/**
 * K6 rich-chart boot: native replacement for super-pinkie
 * `ui/injections/laolao-rich-chart.js` (+ `laolao-rich-chart.css`).
 *
 * Turns finished ```chart code blocks in assistant replies into a Chart.js
 * chart with a 「数据表」 toggle and a 「复制图片」 key, using the pure helpers in
 * `rich-chart.ts` (#151). Invalid specs leave the original code block visible
 * with a one-line reason above it, exactly like the legacy injection.
 *
 * Coexistence with the still-packaged `laolao-rich.js` host (which also owns
 * ```ui / mermaid / followups / app): that script skips every
 * `code[data-pk-seen]` and only scans 160 ms after a DOM change. This boot
 * claims chart blocks on the next tick and marks them `data-pk-seen`, so the
 * legacy host never builds a second chart. When the legacy host's day/night
 * observer deletes our box and clears the mark, the next scan here rebuilds it.
 * Chart blocks the legacy host already claimed are left alone.
 *
 * Chart.js itself is the vendored `laolao-vendor-chart.js` (Chart.js 4.5.1)
 * that ships next to the Control UI; it is only fetched once the first chart
 * block appears, and `window.Chart` is reused when something already loaded it.
 */
import {
  copyImage,
  datasetsOf,
  fileName,
  optionsOf,
  paletteOf,
  parse,
  RichChartError,
  tableOf,
  type CanvasLike,
  type ChartLike,
  type ChartSpec,
  type ElFactory,
} from "./rich-chart.ts";

export const RICH_CHART_CODE_SELECTOR =
  ".chat-group.assistant .chat-text pre > code.language-chart";
export const RICH_CHART_VENDOR_ASSET = "./laolao-vendor-chart.js";
const activeTargets = new WeakSet<RichChartTarget>();
/** Legacy interop: laolao-rich.js destroys `box.__pkChart` when it removes chart boxes. */
export const LEGACY_CHART_PROP = "__pkChart";
/** Legacy interop: Super Pinkie's asset-URL resolver for files shipped next to the Control UI. */
const PINKIE_ASSET_KEY = "__pinkieAsset";

const SEEN_ATTR = "data-pk-seen";
const HIDDEN_ATTR = "data-pk-hidden";
// Other rich renderers use the same presence markers with an empty value.
const NATIVE_SOURCE_OWNER = "native-chart";
const NATIVE_BOX_SELECTOR = ".pk-rich--chart[" + OWNED_CHART_ATTR + "]";

const STREAMING_SELECTOR = ".chat-bubble.streaming";
const THEME_ATTRIBUTES = ["data-pinkie-night", "data-theme", "data-laolao-mode"];
const GENERIC_ERROR = "这段内容格式有误，下面是原文。";
const NOTE_MS = 2400;

export interface ChartInstance extends ChartLike {
  destroy: () => void;
}

export type ChartConstructor = new (
  canvas: HTMLCanvasElement,
  config: { type: string; data: unknown; options: unknown },
) => ChartInstance;

type Timer = ReturnType<typeof setTimeout>;

export type RichChartTarget = Record<string, unknown> & {
  document?: Document;
  navigator?: Navigator;
  Chart?: unknown;
  ClipboardItem?: unknown;
  Pinkie?: { domWatch?: Pick<DomWatchApi, "createObserver"> };
  matchMedia?: (query: string) => { matches: boolean };
  setTimeout?: (callback: () => void, ms?: number) => Timer;
  clearTimeout?: (timer: Timer) => void;
};

export interface RichChartBootOptions {
  /** Overrides how Chart.js is obtained (tests). Defaults to the vendored asset. */
  loadChart?: () => Promise<ChartConstructor>;
}

export interface RichChartBoot {
  /** Claims and renders every finished, unclaimed chart block now. */
  scan: () => void;
  dispose: () => void;
}

type ChartBox = HTMLElement;

function chartOf(box: ChartBox): ChartInstance | undefined {
  return (box as unknown as Record<string, ChartInstance | undefined>)[LEGACY_CHART_PROP];
}

function setChart(box: ChartBox, chart: ChartInstance | undefined): void {
  const record = box as unknown as Record<string, ChartInstance | undefined>;
  if (chart) {
    record[LEGACY_CHART_PROP] = chart;
  } else {
    delete record[LEGACY_CHART_PROP];
  }
}

interface Entry {
  src: string;
  box: ChartBox;
  wrapper: Element;
  epoch: number;
}

const nativeCharts = new WeakMap<ChartBox, ChartInstance>();

function exposeNativeChart(box: ChartBox, chart: ChartInstance): void {
  const destroy = chart.destroy.bind(chart);
  let destroyed = false;
  // The legacy rich host can also dispose a native box during a redraw.
  // Keep its actual Chart instance but give both paths one teardown.
  chart.destroy = () => {
    if (destroyed) {
      return;
    }
    destroyed = true;
    nativeCharts.delete(box);
    if (chartOf(box) === chart) {
      setChart(box, undefined);
    }
    destroy();
  };
  nativeCharts.set(box, chart);
  setChart(box, chart);
}

function destroyChart(box: ChartBox): void {
  try {
    nativeCharts.get(box)?.destroy();
  } catch {
    // A chart whose canvas is already gone may throw on destroy; nothing to keep.
  }
}

function clearOwnedSourceMarker(node: Element, name: string): void {
  if (node.getAttribute(name) === NATIVE_SOURCE_OWNER) {
    node.removeAttribute(name);
  }
}

/**
 * Installs the native chart renderer. Returns null when there is no document
 * or a renderer is already installed on `target`.
 */
export function installRichChart(
  target: RichChartTarget = globalThis as unknown as RichChartTarget,
  options: RichChartBootOptions = {},
): RichChartBoot | null {
  const doc = target.document;
  const watch = target.Pinkie?.domWatch;
  if (
    !doc ||
    activeTargets.has(target) ||
    activeChartDocuments.has(doc) ||
    typeof watch?.createObserver !== "function"
  ) {
    return null;
  }
  const later =
    target.setTimeout ?? ((callback: () => void, ms?: number) => setTimeout(callback, ms));
  const cancel = target.clearTimeout ?? ((timer: Timer) => clearTimeout(timer));

  const el: ElFactory = (tag, className, text) => {
    const node = doc.createElement(tag);
    if (className) {
      node.className = className;
    }
    if (text != null) {
      node.textContent = text;
    }
    return node;
  };

  const assetUrl = (path: string): string => {
    const resolver = target[PINKIE_ASSET_KEY];
    const resolved = typeof resolver === "function" ? String(resolver(path)) : path;
    return new URL(resolved, doc.baseURI).href;
  };

  let chartPromise: Promise<ChartConstructor> | null = null;
  const loadVendorChart = (): Promise<ChartConstructor> => {
    const ready = (): ChartConstructor | null =>
      typeof target.Chart === "function" ? (target.Chart as ChartConstructor) : null;
    const existing = ready();
    if (existing) {
      return Promise.resolve(existing);
    }
    chartPromise ??= new Promise<ChartConstructor>((resolve, reject) => {
      const script = doc.createElement("script");
      script.src = assetUrl(RICH_CHART_VENDOR_ASSET);
      script.async = true;
      script.dataset.pkVendor = "chart";
      script.addEventListener("load", () => {
        const loaded = ready();
        if (loaded) {
          resolve(loaded);
        } else {
          reject(new Error("Chart.js 没有加载"));
        }
      });
      script.addEventListener("error", () => reject(new Error(`加载失败：${script.src}`)));
      doc.head.append(script);
    }).catch((error: unknown) => {
      chartPromise = null;
      throw error;
    });
    return chartPromise;
  };
  const loadChart = options.loadChart ?? loadVendorChart;

  const reducedMotion = (): boolean =>
    target.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;

  const saveFile = (blob: Blob, title: string): void => {
    const url = URL.createObjectURL(blob);
    const link = doc.createElement("a");
    link.href = url;
    link.download = fileName(title);
    doc.body.append(link);
    link.click();
    link.remove();
    later(() => URL.revokeObjectURL(url), 4000);
  };

  const copyDeps = {
    createCanvas: () => doc.createElement("canvas") as unknown as CanvasLike,
    clipboardWrite: async (items: unknown[]): Promise<void> => {
      const clipboard = target.navigator?.clipboard;
      if (typeof clipboard?.write !== "function") {
        throw new Error("no clipboard");
      }
      await clipboard.write(items as ClipboardItem[]);
    },
    createClipboardItem: (blob: Blob): unknown => {
      const Item = target.ClipboardItem as
        | (new (items: Record<string, Blob>) => unknown)
        | undefined;
      if (typeof Item !== "function") {
        throw new Error("no ClipboardItem");
      }
      return new Item({ "image/png": blob });
    },
    saveFile,
  };

  const formatterOf =
    (spec: ChartSpec) =>
    (value: unknown): string => {
      const text = typeof value === "number" ? value.toLocaleString("zh-CN") : String(value);
      if (!spec.unit) {
        return text;
      }
      return text + (/^[%‰℃°]/.test(spec.unit) ? "" : " ") + spec.unit;
    };

  async function render(box: ChartBox, src: string, sourceKey: HTMLButtonElement): Promise<void> {
    const spec = parse(src);
    const Chart = await loadChart();
    if (!box.isConnected) {
      return;
    }
    const pal = paletteOf(box);
    const wrap = el("div", "pk-chart");
    if (spec.title || spec.unit) {
      const head = el("div", "pk-chart__title", spec.title);
      if (spec.unit) {
        head.append(el("span", "pk-chart__unit", `单位：${spec.unit}`));
      }
      wrap.append(head);
    }
    const stage = el("div", "pk-chart__stage");
    const canvas = el("canvas") as HTMLCanvasElement;
    canvas.setAttribute("role", "img");
    canvas.setAttribute("aria-label", `${spec.title || "图表"}。点「数据表」可以看每个数。`);
    const plot = el("div", "pk-chart__plot");
    plot.append(canvas);
    stage.append(plot);
    const bar = el("div", "pk-chart__bar");
    const tableKey = el("button", "pk-chart__key", "数据表") as HTMLButtonElement;
    tableKey.type = "button";
    tableKey.setAttribute("aria-pressed", "false");
    const copyKey = el("button", "pk-chart__key", "复制图片") as HTMLButtonElement;
    copyKey.type = "button";
    const note = el("span", "pk-chart__note");
    note.setAttribute("aria-live", "polite");
    bar.append(tableKey, copyKey, note);
    wrap.append(stage, bar);
    box.append(wrap);

    // Distinguish repeated controls by the displayed title, not by the chart data.
    const title = spec.title.trim();
    const tableName = title ? `数据表：${title}` : "数据表";
    if (title) {
      sourceKey.setAttribute("aria-label", `源码：${title}`);
      tableKey.setAttribute("aria-label", tableName);
      copyKey.setAttribute("aria-label", `复制图片：${title}`);
    }

    const chart = new Chart(canvas, {
      type: spec.type === "area" ? "line" : spec.type,
      data: { labels: spec.labels, datasets: datasetsOf(spec, pal) },
      options: optionsOf(spec, pal, formatterOf(spec), reducedMotion()),
    });
    exposeNativeChart(box, chart);

    let grid: HTMLElement | null = null;
    let noteTimer: Timer | null = null;
    const say = (text: string): void => {
      note.textContent = text;
      if (noteTimer !== null) {
        cancel(noteTimer);
      }
      noteTimer = later(() => {
        note.textContent = "";
      }, NOTE_MS);
    };
    tableKey.addEventListener("click", () => {
      const on = !wrap.classList.contains("is-table");
      if (on && !grid) {
        // Lives inside the stage, over the plot, so toggling does not shift the layout.
        grid = tableOf(spec, el);
        grid.querySelector("table")?.setAttribute("aria-label", tableName);
        stage.append(grid);
      }
      wrap.classList.toggle("is-table", on);
      tableKey.setAttribute("aria-pressed", String(on));
    });
    copyKey.addEventListener("click", async () => {
      copyKey.disabled = true;
      try {
        const how = await copyImage(chart, spec, pal, copyDeps);
        say(how === "copied" ? "已复制，可以直接粘贴" : "剪贴板用不了，已存成图片文件");
      } catch (error) {
        console.warn("[rich-chart] copy", error);
        say("没复制成，请再试一次");
      } finally {
        copyKey.disabled = false;
      }
    });
  }

  const entries = new Map<Element, Entry>();
  let epoch = 0;
  let disposed = false;

  const drop = (code: Element): void => {
    const entry = entries.get(code);
    if (!entry) {
      return;
    }
    entries.delete(code);
    clearOwnedSourceMarker(code, SEEN_ATTR);
    clearOwnedSourceMarker(entry.wrapper, HIDDEN_ATTR);
    destroyChart(entry.box);
    entry.box.remove();
  };

  const build = (code: Element, src: string): void => {
    const wrapper =
      code.closest("details.json-collapse") ??
      code.closest(".code-block-wrapper") ??
      code.closest("pre");
    if (!wrapper) {
      return;
    }
    drop(code);
    const box = el("div", "pk-rich pk-rich--chart") as ChartBox;
    box.setAttribute(OWNED_CHART_ATTR, "");
    const tools = el("div", "pk-rich__tools");
    const sourceKey = el("button", "pk-rich__src", "源码") as HTMLButtonElement;
    sourceKey.type = "button";
    sourceKey.addEventListener("click", () => {
      if (entries.get(code) !== entry) {
        return;
      }
      const owner = wrapper.getAttribute(HIDDEN_ATTR);
      if (owner === NATIVE_SOURCE_OWNER) {
        wrapper.removeAttribute(HIDDEN_ATTR);
      } else if (owner === null) {
        wrapper.setAttribute(HIDDEN_ATTR, NATIVE_SOURCE_OWNER);
      } else {
        return;
      }
      sourceKey.setAttribute("aria-pressed", String(owner !== null));
    });
    tools.append(sourceKey);
    box.append(tools);
    const entry: Entry = { src, box, wrapper, epoch };
    entries.set(code, entry);
    // The legacy laolao-rich.js host skips blocks carrying this mark.
    code.setAttribute(SEEN_ATTR, NATIVE_SOURCE_OWNER);
    if (!wrapper.hasAttribute(HIDDEN_ATTR)) {
      wrapper.setAttribute(HIDDEN_ATTR, NATIVE_SOURCE_OWNER);
    }
    if (wrapper.getAttribute(HIDDEN_ATTR) === NATIVE_SOURCE_OWNER) {
      sourceKey.setAttribute("aria-pressed", "false");
    }
    wrapper.after(box);
    render(box, src, sourceKey).catch((error: unknown) => {
      if (entries.get(code) !== entry) {
        return;
      }
      // Show the original block again so the content never disappears.
      clearOwnedSourceMarker(wrapper, HIDDEN_ATTR);
      sourceKey.removeAttribute("aria-pressed");
      wrapper.before(box);
      box.classList.add("is-error");
      box.append(
        el("div", "pk-rich__error", error instanceof RichChartError ? error.pkUser : GENERIC_ERROR),
      );
      console.warn("[rich-chart]", error);
    });
  };

  const scan = (): void => {
    if (disposed) {
      return;
    }
    for (const code of entries.keys()) {
      if (!code.isConnected) {
        drop(code);
      }
    }
    for (const code of doc.querySelectorAll(RICH_CHART_CODE_SELECTOR)) {
      // Streaming replies are skipped; the block is handled once the reply is final.
      if (code.closest(STREAMING_SELECTOR)) {
        continue;
      }
      const src = (code.textContent ?? "").trim();
      const entry = entries.get(code);
      const owner = code.getAttribute(SEEN_ATTR);
      if (entry) {
        if (owner !== null && owner !== NATIVE_SOURCE_OWNER) {
          drop(code);
        } else if (entry.src !== src || !entry.box.isConnected || entry.epoch !== epoch) {
          build(code, src);
        } else if (owner === null) {
          code.setAttribute(SEEN_ATTR, NATIVE_SOURCE_OWNER);
        }
        continue;
      }
      if (owner !== null) {
        // Already claimed by the legacy laolao-rich.js host.
        continue;
      }
      build(code, src);
    }
  };

  let pending: Timer | null = null;
  const schedule = (): void => {
    if (pending !== null || disposed) {
      return;
    }
    pending = later(() => {
      pending = null;
      scan();
    }, 0);
  };

  const treeObserver = watch.createObserver((records) => {
    for (const record of records) {
      for (const node of record.removedNodes) {
        if (!(node instanceof Element) || node.isConnected) {
          continue;
        }
        if (node.matches(NATIVE_BOX_SELECTOR)) {
          destroyChart(node as ChartBox);
        }
        for (const box of node.querySelectorAll<ChartBox>(NATIVE_BOX_SELECTOR)) {
          destroyChart(box);
        }
      }
    }
    schedule();
  });
  treeObserver.observe(doc.body ?? doc.documentElement, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ["class"],
  });

  // Day/night or mode switch: palettes come from CSS variables, so redraw every chart.
  const themeObserver = watch.createObserver(() => {
    epoch += 1;
    schedule();
  });
  themeObserver.observe(doc.documentElement, {
    attributes: true,
    attributeFilter: THEME_ATTRIBUTES,
  });

  const boot: RichChartBoot = {
    scan,
    dispose: () => {
      if (disposed) {
        return;
      }
      disposed = true;
      treeObserver.disconnect();
      themeObserver.disconnect();
      if (pending !== null) {
        cancel(pending);
        pending = null;
      }
      for (const code of entries.keys()) {
        drop(code);
      }
      activeTargets.delete(target);
      activeChartDocuments.delete(doc);
    },
  };
  activeTargets.add(target);
  activeChartDocuments.add(doc);
  scan();
  return boot;
}
