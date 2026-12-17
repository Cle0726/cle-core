// K6 rich-chart: native ```chart renderer (ui/src/lib/rich-chart/rich-chart-boot.ts)
// replacing super-pinkie ui/injections/laolao-rich-chart.js + laolao-rich-chart.css.
// Two captures: an assistant reply with a bar chart (title + unit) and a
// doughnut chart, and the same reply with the 「数据表」 view open plus an
// invalid spec that falls back to the source block with a reason line.
import { readFile } from "node:fs/promises";
import { captureShots } from "./lib.mjs";

// Legacy injection blocked in pinkie mode (coordinator rule for K6 migrations):
// this PR migrates laolao-rich-chart.js + laolao-rich-chart.css, so both are
// answered with an empty 200 before navigation. Blocked files:
//   - laolao-rich-chart.js
//   - laolao-rich-chart.css
// laolao-rich.js (host for ```ui / mermaid / followups / app) only imports them
// when it draws a chart itself; the native boot claims every chart block first,
// so normally neither is requested at all. The check below therefore asserts
// "one native box per block, none built by the legacy host" instead of
// requiring the stub to have been hit.
const LEGACY_CHART = /\/laolao-rich-chart\.(js|css)(?:\?|$)/;
// Bare mode serves ui/src, which does not ship the vendored Chart.js. Point
// RICH_CHART_VENDOR at super-pinkie ui/injections/laolao-vendor-chart.js for
// local runs; pinkie mode (CI) serves the real file from the product bundle.
const VENDOR_CHART = /\/laolao-vendor-chart\.js(?:\?|$)/;
const state = new WeakMap();

async function prepare({ page, pinkie }) {
  const blocked = [];
  state.set(page, { blocked, pinkie });
  await page.route(LEGACY_CHART, (route) => {
    const url = route.request().url();
    blocked.push(url);
    return route.fulfill({
      status: 200,
      contentType: url.includes(".css") ? "text/css" : "application/javascript",
      body: "",
    });
  });
  if (!pinkie) {
    const vendor = process.env.RICH_CHART_VENDOR;
    if (!vendor) {
      throw new Error("bare mode: set RICH_CHART_VENDOR to laolao-vendor-chart.js");
    }
    const body = await readFile(vendor);
    await page.route(VENDOR_CHART, (route) =>
      route.fulfill({ status: 200, contentType: "application/javascript", body }),
    );
  }
}

async function waitForCharts(page, { charts, errors }) {
  await page.waitForFunction(
    (want) => {
      const boxes = [...document.querySelectorAll(".pk-rich--chart")];
      const drawn = boxes.filter(
        (b) => !b.classList.contains("is-error") && b.querySelector("canvas"),
      );
      const failed = boxes.filter((b) => b.classList.contains("is-error"));
      return drawn.length === want.charts && failed.length === want.errors;
    },
    { charts, errors },
    { timeout: 30000 },
  );
  const st = state.get(page);
  const report = await page.evaluate(() => ({
    native: document.querySelectorAll(".pk-rich--chart[data-pk-native-chart]").length,
    legacyHost: Object.hasOwn(window, "__laolaoRich"),
    blocks: document.querySelectorAll(".chat-group.assistant code.language-chart").length,
    boxes: document.querySelectorAll(".pk-rich--chart").length,
    unclaimed: document.querySelectorAll(
      ".chat-group.assistant code.language-chart:not([data-pk-seen])",
    ).length,
  }));
  console.log("[rich-chart] legacy injection blocked", {
    pinkie: st?.pinkie,
    blocked: st?.blocked,
  });
  console.log("[rich-chart] boot", report);
  if (!report.native || report.native !== report.boxes) {
    throw new Error("native rich-chart boot is not installed");
  }
  if (report.boxes !== report.blocks || report.unclaimed !== 0) {
    throw new Error(`expected one native box per chart block, got ${JSON.stringify(report)}`);
  }
  // Let Chart.js settle its first layout (animation is off under reduced motion).
  await page.evaluate(
    () =>
      new Promise((resolve) => {
        requestAnimationFrame(() => requestAnimationFrame(resolve));
      }),
  );
}

// The thread auto-scrolls to the bottom; bring the first chart card to the top
// so its title, plot or table header are in frame.
async function showFirstChart(page) {
  await page
    .locator(".pk-rich--chart")
    .first()
    .evaluate((box) => box.scrollIntoView({ block: "start" }));
}

const fence = (spec) => "```chart\n" + JSON.stringify(spec, null, 2) + "\n```";

const barSpec = {
  type: "bar",
  title: "三个月的花销都在往下走",
  labels: ["8月", "9月", "10月"],
  series: [
    { name: "吃饭", data: [2400, 2050, 1760] },
    { name: "出行", data: [680, 720, 540] },
  ],
  unit: "元",
};
const doughnutSpec = {
  type: "doughnut",
  title: "十月花销构成",
  labels: ["吃饭", "出行", "房租", "其他"],
  data: [1760, 540, 3200, 410],
  unit: "元",
};
const badSpec = { type: "pie", labels: ["甲", "乙"], series: [{ data: [1, 2] }, { data: [3, 4] }] };

function scenario(text) {
  const now = Date.now();
  return {
    sessionKey: "agent:main:main",
    historyMessages: [
      {
        role: "user",
        content: "帮我把最近三个月的花销画成图。",
        timestamp: now - 4000,
        __openclaw: { id: "user-1" },
      },
      {
        role: "assistant",
        model: "gpt-5.5",
        provider: "openai",
        content: [{ type: "text", text }],
        stopReason: "stop",
        timestamp: now - 2000,
        __openclaw: { id: "assistant-1" },
      },
    ],
  };
}

// 1. Bar (two series, title + unit) and doughnut charts drawn natively.
await captureShots({
  name: "k6-rich-chart",
  route: "chat",
  scenario: scenario(
    [
      "按月看，吃饭这一项降得最多：",
      fence(barSpec),
      "十月里房租占了一半多：",
      fence(doughnutSpec),
    ].join("\n\n"),
  ),
  prepare,
  async setup({ page }) {
    await waitForCharts(page, { charts: 2, errors: 0 });
    await showFirstChart(page);
  },
});

// 2. 「数据表」 view on the bar chart, plus an invalid spec showing its reason.
await captureShots({
  name: "k6-rich-chart-table",
  route: "chat",
  scenario: scenario(
    [
      "每个月的数在这里：",
      fence(barSpec),
      "这一张写错了（饼图只能有一组数）：",
      fence(badSpec),
    ].join("\n\n"),
  ),
  prepare,
  async setup({ page }) {
    await waitForCharts(page, { charts: 1, errors: 1 });
    const key = page.locator(".pk-rich--chart:not(.is-error) .pk-chart__key", {
      hasText: "数据表",
    });
    await key.click();
    await page.locator(".pk-chart.is-table .pk-chart__table").waitFor();
    await showFirstChart(page);
    const reason = await page.locator(".pk-rich--chart.is-error .pk-rich__error").textContent();
    console.log("[rich-chart] error line", reason);
    if (!reason?.includes("饼图、环形图只能有一组数据")) {
      throw new Error(`unexpected error line: ${reason}`);
    }
  },
});
