/* @vitest-environment jsdom */

// These lifecycle and DOM-structure assertions do not replace narrow/wide PR shots.
import { afterEach, describe, expect, it, vi } from "vitest";
import { DOM_WATCH_API } from "../dom-watch/dom-watch-boot.ts";
import {
  installRichChart,
  LEGACY_CHART_PROP,
  type ChartConstructor,
  type ChartInstance,
  type RichChartBoot,
} from "./rich-chart-boot.ts";

const CHART = ".pk-rich--chart[data-pk-native-chart]";
const LABELS = ["10月", "11月", "12月"];

function spec(title: string, seriesCount = 1): string {
  return JSON.stringify({
    type: "bar",
    title,
    unit: "元",
    labels: LABELS,
    series: Array.from({ length: seriesCount }, (_, index) => ({
      name: "第 " + (index + 1) + " 组季度消费记录",
      data: [index * 100 + 1, index * 100 + 2, index * 100 + 3],
    })),
  });
}

function appendReply(source: string) {
  const group = document.createElement("div");
  group.className = "chat-group assistant";
  group.innerHTML =
    '<div class="chat-bubble"><div class="chat-text"><div class="code-block-wrapper">' +
    '<pre><code class="language-chart"></code></pre></div></div></div>';
  const code = group.querySelector("code.language-chart")!;
  const wrapper = group.querySelector(".code-block-wrapper")!;
  code.textContent = source;
  document.body.append(group);
  return { group, wrapper, code };
}

function chartIn(group: Element): HTMLElement {
  const boxes = group.querySelectorAll<HTMLElement>(CHART);
  expect(boxes).toHaveLength(1);
  const box = boxes[0]!;
  expect(box.querySelectorAll("canvas")).toHaveLength(1);
  return box;
}

function chartOf(box: HTMLElement): ChartInstance | undefined {
  return (box as HTMLElement & { [LEGACY_CHART_PROP]?: ChartInstance })[LEGACY_CHART_PROP];
}

// Use the same scheduled DOM observer path as production, including a task
// boundary after removal; reparenting within a single tick is a different case.
async function flushDom(): Promise<void> {
  for (let i = 0; i < 3; i += 1) {
    await new Promise<void>((resolve) => {
      setTimeout(resolve, 0);
    });
  }
}

let boot: RichChartBoot | null = null;

function startHarness({ deferVendor = false } = {}) {
  const instances: Array<{ canvas: HTMLCanvasElement; destroySpy: ReturnType<typeof vi.fn> }> = [];
  const Chart = class {
    readonly destroySpy = vi.fn();
    readonly destroy = this.destroySpy;

    constructor(readonly canvas: HTMLCanvasElement) {
      instances.push(this);
    }
  } as unknown as ChartConstructor;

  let completeVendor = (_chart: ChartConstructor): void => {
    throw new Error("vendor promise was not initialized");
  };
  const pendingVendor = new Promise<ChartConstructor>((resolve) => {
    completeVendor = resolve;
  });
  const loadChart = vi.fn(() => (deferVendor ? pendingVendor : Promise.resolve(Chart)));
  const installed = installRichChart({ document, Pinkie: { domWatch: DOM_WATCH_API } }, { loadChart });
  if (!installed) {
    throw new Error("Native chart boot was not installed");
  }
  boot = installed;
  return { installed, instances, loadChart, resolveVendor: () => completeVendor(Chart) };
}

afterEach(() => {
  boot?.dispose();
  boot = null;
  document.body.replaceChildren();
  vi.restoreAllMocks();
});

describe("native chart lifecycle", () => {
  it("names repeated controls and tables by their visible chart titles", async () => {
    const replies = ["甲样本", "乙样本 <B>"].map((title) => ({
      title,
      group: appendReply(spec(title)).group,
    }));
    startHarness();
    await flushDom();
    for (const { title, group } of replies) {
      const box = chartIn(group);
      const keys = Array.from(box.querySelectorAll("button"));
      const actions = ["源码", "数据表", "复制图片"];
      expect(keys.map((key) => key.textContent)).toEqual(actions);
      expect(keys.map((key) => key.getAttribute("aria-label"))).toEqual(
        actions.map((action) => action + "：" + title),
      );
      const tableKey = box.querySelector<HTMLButtonElement>(".pk-chart__key")!;
      tableKey.click();
      const table = box.querySelector("table")!;
      expect(table.getAttribute("aria-label")).toBe("数据表：" + title);
      expect(table.hasAttribute("data-pk-nosort")).toBe(true);
      expect(table.querySelectorAll('th[scope="row"]')).toHaveLength(LABELS.length);
      expect(box.querySelector("b")).toBeNull();
    }
  });

  it.each(["", "   "])(
    "keeps generic names for a blank title %j without reading the data",
    async (title) => {
      const { group } = appendReply(spec(title));
      startHarness();
      await flushDom();
      const box = chartIn(group);
      expect(
        Array.from(
          box.querySelectorAll("button"),
          (b) => b.getAttribute("aria-label") ?? b.textContent,
        ),
      ).toEqual(["源码", "数据表", "复制图片"]);
      box.querySelector<HTMLButtonElement>(".pk-chart__key")!.click();
      expect(box.querySelector("table")?.getAttribute("aria-label")).toBe("数据表");
    },
  );

  it("announces the initial source state without resetting a toggle made before rendering", async () => {
    const { group, wrapper } = appendReply(spec("   本图   "));
    const { resolveVendor } = startHarness({ deferVendor: true });
    const source = group.querySelector<HTMLButtonElement>(".pk-rich__src")!;
    expect(source.getAttribute("aria-pressed")).toBe("false");
    source.click();
    resolveVendor();
    await flushDom();
    expect(source.getAttribute("aria-label")).toBe("源码：本图");
    expect(source.getAttribute("aria-pressed")).toBe("true");
    expect(wrapper.hasAttribute("data-pk-hidden")).toBe(false);
    source.click();
    expect(source.getAttribute("aria-pressed")).toBe("false");
    expect(wrapper.hasAttribute("data-pk-hidden")).toBe(true);
  });

  it("uses the replacement title when the same reply is redrawn", async () => {
    const { group, code } = appendReply(spec("旧图"));
    const { installed } = startHarness();
    await flushDom();
    const original = chartIn(group);
    code.textContent = spec("新图");
    installed.scan();
    await flushDom();
    const current = chartIn(group);
    expect(current).not.toBe(original);
    expect(current.querySelector(".pk-rich__src")?.getAttribute("aria-label")).toBe("源码：新图");
    current.querySelector<HTMLButtonElement>(".pk-chart__key")!.click();
    expect(current.querySelector("table")?.getAttribute("aria-label")).toBe("数据表：新图");
  });

  it("does not claim another renderer's source state or chart", async () => {
    const marked = appendReply(spec("已有图表"));
    marked.code.setAttribute("data-pk-seen", "other");
    const { group, wrapper } = appendReply(spec("已有源码状态"));
    wrapper.setAttribute("data-pk-hidden", "other");
    startHarness();
    await flushDom();
    expect(marked.group.querySelector(CHART)).toBeNull();
    const source = chartIn(group).querySelector<HTMLButtonElement>(".pk-rich__src")!;
    expect(source.hasAttribute("aria-pressed")).toBe(false);
    expect(wrapper.getAttribute("data-pk-hidden")).toBe("other");
  });

  it("drops the pending source state if the chart falls back to plain text", async () => {
    const warning = vi.spyOn(console, "warn").mockImplementation(() => {});
    const { group, wrapper } = appendReply("invalid");
    startHarness();
    await flushDom();
    expect(warning).toHaveBeenCalledOnce();
    expect(wrapper.hasAttribute("data-pk-hidden")).toBe(false);
    const source = group.querySelector<HTMLButtonElement>(".is-error .pk-rich__src")!;
    expect(source.hasAttribute("aria-pressed")).toBe(false);
    expect(source.hasAttribute("aria-label")).toBe(false);
  });

  it("destroys a detached chart once and rebuilds when the exact reply nodes are reinserted", async () => {
    // This intentionally reuses the original Element objects. Ordinary chat
    // A → B → A uses a keyed message renderer and can create fresh Elements.
    const a = appendReply(spec("会话 A"));
    const { installed, instances } = startHarness();
    await flushDom();
    const original = chartIn(a.group);
    const first = instances[0]!;
    expect(chartOf(original)).toBe(first);

    installed.scan();
    await flushDom();
    expect(chartIn(a.group)).toBe(original);
    expect(instances).toHaveLength(1);
    expect(first.destroySpy).not.toHaveBeenCalled();

    a.group.remove();
    await flushDom();
    expect(first.destroySpy).toHaveBeenCalledTimes(1);
    expect(chartOf(original)).toBeUndefined();
    expect(a.code.hasAttribute("data-pk-seen")).toBe(false);
    expect(a.wrapper.hasAttribute("data-pk-hidden")).toBe(false);

    const b = appendReply(spec("会话 B"));
    await flushDom();
    const bChart = instances[1]!;
    expect(chartOf(chartIn(b.group))).toBe(bChart);
    b.group.remove();
    await flushDom();
    expect(bChart.destroySpy).toHaveBeenCalledTimes(1);

    document.body.append(a.group);
    await flushDom();
    const reopened = chartIn(a.group);
    expect(reopened).not.toBe(original);
    expect(reopened.querySelector(".pk-chart__title")?.textContent).toContain("会话 A");
    expect(instances).toHaveLength(3);
    expect(chartOf(reopened)).toBe(instances[2]);
    expect(a.code.hasAttribute("data-pk-seen")).toBe(true);
    expect(a.wrapper.hasAttribute("data-pk-hidden")).toBe(true);
    expect(first.destroySpy).toHaveBeenCalledTimes(1);
    expect(bChart.destroySpy).toHaveBeenCalledTimes(1);
    expect(instances[2]!.destroySpy).not.toHaveBeenCalled();
  });

  it("keeps foreign markers and never tears down foreign chart data", async () => {
    const a = appendReply(spec("Local"));
    const { instances } = startHarness();
    await flushDom();

    const ownBox = chartIn(a.group);
    const foreign = { destroy: vi.fn() };
    // Another renderer may reuse the shared marker names and the legacy property.
    a.code.setAttribute("data-pk-seen", "");
    a.wrapper.setAttribute("data-pk-hidden", "");
    Object.assign(ownBox, { [LEGACY_CHART_PROP]: foreign });
    const sibling = document.createElement("div");
    sibling.className = "pk-rich--chart";
    Object.assign(sibling, { [LEGACY_CHART_PROP]: foreign });
    a.group.append(sibling);

    a.group.remove();
    await flushDom();
    expect(instances[0]!.destroySpy).toHaveBeenCalledTimes(1);
    expect(foreign.destroy).not.toHaveBeenCalled();
    expect(chartOf(ownBox)).toBe(foreign);
    expect(chartOf(sibling)).toBe(foreign);
    expect(a.code.getAttribute("data-pk-seen")).toBe("");
    expect(a.wrapper.getAttribute("data-pk-hidden")).toBe("");
  });

  it.each(["legacy first", "native first"])("tears down once when %s observes removal", async (order) => {
    const a = appendReply(spec("Shared"));
    const { instances } = startHarness();
    await flushDom();
    const box = chartIn(a.group);
    const legacyHandle = chartOf(box)!;

    if (order === "legacy first") {
      legacyHandle.destroy();
    }
    a.group.remove();
    await flushDom();
    legacyHandle.destroy();
    expect(instances[0]!.destroySpy).toHaveBeenCalledTimes(1);
    expect(chartOf(box)).toBeUndefined();
  });

  it("never constructs a chart for a reply detached before the shared vendor load completes", async () => {
    const a = appendReply(spec("先离开的会话"));
    const { instances, loadChart, resolveVendor } = startHarness({ deferVendor: true });
    await flushDom();
    const staleBox = a.group.querySelector(CHART)!;
    expect(staleBox).not.toBeNull();
    expect(loadChart).toHaveBeenCalledTimes(1);
    expect(instances).toHaveLength(0);

    a.group.remove();
    await flushDom();
    const b = appendReply(spec("仍在前台的会话"));
    await flushDom();
    expect(loadChart).toHaveBeenCalledTimes(2);
    resolveVendor();
    await flushDom();

    const box = chartIn(b.group);
    expect(box.querySelector(".pk-chart__title")?.textContent).toContain("仍在前台的会话");
    expect(staleBox.querySelector("canvas")).toBeNull();
    expect(document.querySelectorAll(CHART)).toHaveLength(1);
    expect(instances).toHaveLength(1);
    expect(chartOf(box)).toBe(instances[0]);
    expect(instances[0]!.destroySpy).not.toHaveBeenCalled();
  });

  it.each([1, 8])("keeps the same canvas and all cells across table toggles (%i series)", async (series) => {
    const reply = appendReply(spec("数据表", series));
    const { instances } = startHarness();
    await flushDom();
    const box = chartIn(reply.group);
    const canvas = box.querySelector("canvas")!;
    const tableKey = Array.from(box.querySelectorAll<HTMLButtonElement>(".pk-chart__key")).find(
      (button) => button.textContent === "数据表",
    )!;

    tableKey.click();
    expect(tableKey.getAttribute("aria-pressed")).toBe("true");
    expect(box.querySelectorAll("thead th")).toHaveLength(series + 1);
    const lastRow = box.querySelector("tbody tr:last-child")!;
    expect(lastRow.querySelectorAll("td")).toHaveLength(series);
    expect(lastRow.querySelector("td:last-child")?.textContent).toBe(String((series - 1) * 100 + 3));
    const grid = box.querySelector(".pk-chart__grid")!;

    tableKey.click();
    expect(tableKey.getAttribute("aria-pressed")).toBe("false");
    tableKey.click();
    await flushDom();
    expect(box.querySelectorAll(".pk-chart__grid")).toHaveLength(1);
    expect(box.querySelector(".pk-chart__grid")).toBe(grid);
    expect(box.querySelector("canvas")).toBe(canvas);
    expect(instances).toHaveLength(1);
    expect(chartOf(box)).toBe(instances[0]);
    expect(instances[0]!.destroySpy).not.toHaveBeenCalled();
  });
});
