/* @vitest-environment jsdom */

// K6 rich-chart boot: native replacement for laolao-rich-chart.js (+ .css).
import { afterEach, describe, expect, it, vi } from "vitest";
import { DOM_WATCH_API } from "../dom-watch/dom-watch-boot.ts";
import { installRich } from "../rich-math/rich-boot.ts";
import {
  installRichChart,
  LEGACY_CHART_PROP,
  type ChartConstructor,
  type RichChartBoot,
  type RichChartTarget,
} from "./rich-chart-boot.ts";

const SPEC = JSON.stringify({
  type: "bar",
  title: "三个月的花销",
  labels: ["8月", "9月", "10月"],
  series: [{ name: "吃饭", data: [2400, 2050, 1760] }],
  unit: "元",
});

type FakeChart = {
  canvas: HTMLCanvasElement;
  config: { type: string; data: { labels: string[]; datasets: unknown[] }; options: unknown };
  destroy: () => void;
  destroySpy: ReturnType<typeof vi.fn>;
};

let boot: RichChartBoot | null = null;
let charts: FakeChart[] = [];

const FakeChartCtor = function (
  this: FakeChart,
  canvas: HTMLCanvasElement,
  config: FakeChart["config"],
) {
  this.canvas = canvas;
  this.config = config;
  this.destroySpy = vi.fn();
  this.destroy = this.destroySpy;
  charts.push(this);
} as unknown as ChartConstructor;

function target(extra: Partial<RichChartTarget> = {}): RichChartTarget {
  return { document, Pinkie: { domWatch: DOM_WATCH_API }, ...extra } as RichChartTarget;
}

function start(
  extra: Partial<RichChartTarget> = {},
  loadChart: () => Promise<ChartConstructor> = () => Promise.resolve(FakeChartCtor),
): RichChartBoot {
  const installed = installRichChart(target(extra), { loadChart });
  if (!installed) {
    throw new Error("installRichChart returned null");
  }
  boot = installed;
  return installed;
}

/** Mirrors the native markdown render: assistant group → bubble → .chat-text → code-block-wrapper. */
function reply(src: string, opts: { streaming?: boolean; role?: string } = {}) {
  const group = document.createElement("div");
  group.className = `chat-group ${opts.role ?? "assistant"}`;
  const bubble = document.createElement("div");
  bubble.className = opts.streaming ? "chat-bubble streaming" : "chat-bubble";
  const text = document.createElement("div");
  text.className = "chat-text";
  const wrapper = document.createElement("div");
  wrapper.className = "code-block-wrapper";
  const pre = document.createElement("pre");
  const code = document.createElement("code");
  code.className = "language-chart";
  code.textContent = src;
  pre.append(code);
  wrapper.append(pre);
  text.append(wrapper);
  bubble.append(text);
  group.append(bubble);
  document.body.append(group);
  return { group, bubble, text, wrapper, code };
}

const flush = async (): Promise<void> => {
  for (let i = 0; i < 3; i += 1) {
    await new Promise((resolve) => {
      setTimeout(resolve, 0);
    });
  }
};

afterEach(() => {
  boot?.dispose();
  boot = null;
  charts = [];
  document.body.replaceChildren();
  document.documentElement.removeAttribute("data-pinkie-night");
  for (const script of document.head.querySelectorAll("script")) {
    script.remove();
  }
  vi.restoreAllMocks();
});

describe("installRichChart", () => {
  it("claims a finished assistant chart block, hides the source and draws one chart", async () => {
    const { text, wrapper, code } = reply(SPEC);
    start();
    await flush();

    expect(code.hasAttribute("data-pk-seen")).toBe(true);
    expect(wrapper.hasAttribute("data-pk-hidden")).toBe(true);
    const box = text.querySelector(".pk-rich.pk-rich--chart");
    expect(box?.previousElementSibling).toBe(wrapper);
    expect(charts).toHaveLength(1);
    expect(charts[0].config.type).toBe("bar");
    expect(charts[0].config.data.labels).toEqual(["8月", "9月", "10月"]);
    expect(box?.querySelector(".pk-chart__title")?.textContent).toBe("三个月的花销单位：元");
    expect(box?.querySelector("canvas")?.getAttribute("aria-label")).toBe(
      "三个月的花销。点「数据表」可以看每个数。",
    );
    const keys = [...(box?.querySelectorAll(".pk-chart__key") ?? [])].map((k) => k.textContent);
    expect(keys).toEqual(["数据表", "复制图片"]);
    expect((box as unknown as Record<string, unknown>)[LEGACY_CHART_PROP]).toBe(charts[0]);
  });

  it("maps area charts onto Chart.js line charts", async () => {
    reply(JSON.stringify({ type: "area", labels: ["a", "b"], data: [1, 2] }));
    start();
    await flush();
    expect(charts[0].config.type).toBe("line");
  });

  it("skips streaming replies and user messages, then renders once the reply is final", async () => {
    const user = reply(SPEC, { role: "user" });
    const live = reply(SPEC, { streaming: true });
    start();
    await flush();
    expect(charts).toHaveLength(0);
    expect(live.code.hasAttribute("data-pk-seen")).toBe(false);

    live.bubble.classList.remove("streaming");
    await flush();
    expect(charts).toHaveLength(1);
    expect(live.code.hasAttribute("data-pk-seen")).toBe(true);
    expect(user.code.hasAttribute("data-pk-seen")).toBe(false);
  });

  it("leaves blocks the legacy laolao-rich.js host already claimed alone", async () => {
    const { code, wrapper } = reply(SPEC);
    code.setAttribute("data-pk-seen", "");
    start();
    await flush();
    expect(charts).toHaveLength(0);
    expect(wrapper.hasAttribute("data-pk-hidden")).toBe(false);
  });

  it("keeps the source visible with the reason above it when the spec is invalid", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const { text, wrapper } = reply('{"labels": ["a", "b"], "data": [1]}');
    start();
    await flush();

    expect(charts).toHaveLength(0);
    expect(wrapper.hasAttribute("data-pk-hidden")).toBe(false);
    const box = text.querySelector(".pk-rich--chart.is-error");
    expect(box?.nextElementSibling).toBe(wrapper);
    expect(box?.querySelector(".pk-rich__error")?.textContent).toBe(
      "图表格式有误：这组数据有 1 个数，labels 有 2 个。下面是原文。",
    );
  });

  it("falls back to the source when Chart.js cannot load", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const { text, wrapper } = reply(SPEC);
    start({}, () => Promise.reject(new Error("加载失败")));
    await flush();

    expect(wrapper.hasAttribute("data-pk-hidden")).toBe(false);
    expect(text.querySelector(".pk-rich__error")?.textContent).toBe(
      "这段内容格式有误，下面是原文。",
    );
  });

  it("toggles the data table inside the stage and the source with the 源码 key", async () => {
    const { text, wrapper } = reply(SPEC);
    start();
    await flush();
    const box = text.querySelector(".pk-rich--chart") as HTMLElement;
    const tableKey = box.querySelector(".pk-chart__key") as HTMLButtonElement;

    tableKey.click();
    const chart = box.querySelector(".pk-chart") as HTMLElement;
    expect(chart.classList.contains("is-table")).toBe(true);
    expect(tableKey.getAttribute("aria-pressed")).toBe("true");
    const rows = [...box.querySelectorAll(".pk-chart__stage .pk-chart__table tbody tr")].map(
      (tr) => tr.textContent,
    );
    expect(rows).toEqual(["8月2,400", "9月2,050", "10月1,760"]);
    tableKey.click();
    tableKey.click();
    expect(box.querySelectorAll(".pk-chart__grid")).toHaveLength(1);

    const sourceKey = box.querySelector(".pk-rich__src") as HTMLButtonElement;
    sourceKey.click();
    expect(wrapper.hasAttribute("data-pk-hidden")).toBe(false);
    expect(sourceKey.getAttribute("aria-pressed")).toBe("true");
    sourceKey.click();
    expect(wrapper.hasAttribute("data-pk-hidden")).toBe(true);
  });

  it("redraws with the new palette when day/night switches", async () => {
    const { text } = reply(SPEC);
    start();
    await flush();
    const first = charts[0];

    document.documentElement.setAttribute("data-pinkie-night", "");
    await flush();

    expect(first.destroySpy).toHaveBeenCalledTimes(1);
    expect(charts).toHaveLength(2);
    expect(text.querySelectorAll(".pk-rich--chart")).toHaveLength(1);
  });

  it("rebuilds a chart whose box the legacy host's retheme removed", async () => {
    const { text, code } = reply(SPEC);
    start();
    await flush();
    // laolao-rich.js retheme: destroy + remove every .pk-rich--chart, clear the mark.
    const box = text.querySelector(".pk-rich--chart") as HTMLElement;
    box.remove();
    code.removeAttribute("data-pk-seen");
    await flush();

    expect(charts).toHaveLength(2);
    expect(code.hasAttribute("data-pk-seen")).toBe(true);
    expect(text.querySelectorAll(".pk-rich--chart")).toHaveLength(1);
  });

  it("destroys the chart when its message leaves the DOM", async () => {
    const { group } = reply(SPEC);
    start();
    await flush();
    group.remove();
    await flush();
    expect(charts[0].destroySpy).toHaveBeenCalled();
  });

  it("loads the vendored Chart.js through __pinkieAsset only once a chart block appears", async () => {
    const pinkieAsset = vi.fn((path: string) => `/pinkie-assets/${path.replace("./", "")}`);
    const host = target({ __pinkieAsset: pinkieAsset });
    boot = installRichChart(host);
    expect(document.head.querySelector("script[data-pk-vendor]")).toBeNull();

    reply(SPEC);
    boot?.scan();
    const script = document.head.querySelector<HTMLScriptElement>('script[data-pk-vendor="chart"]');
    expect(script?.src).toBe(
      new URL("/pinkie-assets/laolao-vendor-chart.js", document.baseURI).href,
    );

    host.Chart = FakeChartCtor;
    script?.dispatchEvent(new Event("load"));
    await flush();
    expect(charts).toHaveLength(1);
  });

  it("reuses an already loaded window.Chart without adding a script", async () => {
    reply(SPEC);
    boot = installRichChart(target({ Chart: FakeChartCtor }));
    await flush();
    expect(document.head.querySelector("script[data-pk-vendor]")).toBeNull();
    expect(charts).toHaveLength(1);
  });

  it("installs once per target and dispose restores the source block", async () => {
    const host = target();
    const { wrapper, code, text } = reply(SPEC);
    boot = installRichChart(host, { loadChart: () => Promise.resolve(FakeChartCtor) });
    expect(boot).not.toBeNull();
    expect(Object.hasOwn(host, "__pinkieRichChart")).toBe(false);
    expect(installRichChart(host)).toBeNull();
    await flush();

    boot?.dispose();
    boot = null;
    expect(Object.hasOwn(host, "__pinkieRichChart")).toBe(false);
    expect(charts[0].destroySpy).toHaveBeenCalled();
    expect(text.querySelector(".pk-rich--chart")).toBeNull();
    expect(wrapper.hasAttribute("data-pk-hidden")).toBe(false);
    expect(code.hasAttribute("data-pk-seen")).toBe(false);
  });

  it("uses the shared observers, releases both, and can restart without publishing a global", () => {
    const stops: Array<() => number> = [];
    const createObserver = vi.fn((callback: MutationCallback) => {
      const observer = DOM_WATCH_API.createObserver(callback);
      const stop = vi.spyOn(observer, "disconnect");
      stops.push(() => stop.mock.calls.length);
      return observer;
    });
    const host = target({ Pinkie: { domWatch: { createObserver } } });
    const first = installRichChart(host);
    expect(createObserver).toHaveBeenCalledTimes(2);
    first?.dispose();
    expect(stops.every((stop) => stop() === 1)).toBe(true);
    boot = installRichChart(host);
    expect(boot).not.toBeNull();
    first?.dispose();
    expect(installRichChart(host)).toBeNull();
    expect(Object.hasOwn(host, "__pinkieRichChart")).toBe(false);
  });

  it("leaves blocks available to the legacy host without the shared observer", () => {
    const { code } = reply(SPEC);
    expect(installRichChart(target({ Pinkie: {} }))).toBeNull();
    expect(code.hasAttribute("data-pk-seen")).toBe(false);
  });

  it("a generic rich host scanning first yields charts to this renderer, including on theme changes", async () => {
    vi.stubGlobal("Pinkie", { domWatch: DOM_WATCH_API });
    const rich = installRich();
    expect(rich).not.toBeNull();
    try {
      const asset = vi.fn((name: string) => name);
      vi.stubGlobal("__pinkieAsset", asset);
      const { code, text, wrapper } = reply(SPEC);
      // Real boot order: rich step 590 can run before chart step 814.
      rich?.publicApi.scan();
      await flush();
      expect(code.hasAttribute("data-pk-seen")).toBe(false);
      expect(wrapper.hasAttribute("data-pk-hidden")).toBe(false);
      expect(text.querySelector(".pk-rich--chart")).toBeNull();
      expect(asset.mock.calls.flat()).not.toContain("./laolao-rich-chart.js");
      expect(asset.mock.calls.flat()).not.toContain("./laolao-rich-chart.css");
      boot = installRichChart(target(), { loadChart: () => Promise.resolve(FakeChartCtor) });
      boot?.scan();
      await flush();
      const first = text.querySelector(".pk-rich--chart[data-pk-native-chart]");
      expect(first).not.toBeNull();
      expect(text.querySelectorAll(".pk-rich--chart")).toHaveLength(1);
      document.documentElement.toggleAttribute("data-pinkie-night", true);
      await flush();
      expect(text.querySelectorAll(".pk-rich--chart[data-pk-native-chart]")).toHaveLength(1);
      expect(charts).toHaveLength(2);
      expect(charts[0].destroySpy).toHaveBeenCalledTimes(1);
      expect(charts[1].destroySpy).not.toHaveBeenCalled();
    } finally {
      rich?.dispose();
      vi.unstubAllGlobals();
    }
  });

  it("returns null without a document", () => {
    expect(installRichChart({} as RichChartTarget)).toBeNull();
  });
});
