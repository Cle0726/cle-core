// K6 laolao-usage-cache parity: the 缓存命中 panel under the usage page and the
// no-cache mark on the summary card, drawn by the native code
// (ui/src/pages/usage/cache-panel.ts, usage-page.ts, styles/usage-cache.css).
//
// Blocked legacy injection (coordinator rule 12-07 17:32, every K6 migration):
//   laolao-usage-cache.js
//   laolao-usage-cache.css
// are answered with an empty 200 so the shot shows only what the native code
// draws. captureShots runs `setup` after the first navigation, so the route is
// installed there and the page reloaded once.
import { captureShots } from "./lib.mjs";

const BLOCKED = /\/laolao-usage-cache\.(?:js|css)(?:\?|$)/;
const day = (offset) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);

const modelTotals = (input, cacheRead, cacheWrite, output, totalCost) => ({
  input,
  output,
  cacheRead,
  cacheWrite,
  totalTokens: input + output + cacheRead + cacheWrite,
  totalCost,
  inputCost: 0,
  outputCost: 0,
  cacheReadCost: 0,
  cacheWriteCost: 0,
  missingCostEntries: 0,
});
const gpt = modelTotals(420_000, 1_380_000, 96_000, 64_000, 22);
const opus = modelTotals(310_000, 8_000, 0, 41_000, 10);
const totals = modelTotals(730_000, 1_388_000, 96_000, 105_000, 32);
const daily = [-2, -1, 0].map((offset) =>
  Object.assign(modelTotals(243_000, 462_000, 32_000, 35_000, 10.6), { date: day(offset) }),
);
const messages = { total: 40, user: 20, assistant: 20, toolCalls: 12, toolResults: 12, errors: 0 };
const byModel = [
  { provider: "openai", model: "gpt-5.5", count: 30, totals: gpt },
  { provider: "anthropic", model: "claude-opus-4-6", count: 10, totals: opus },
];

await captureShots({
  name: "k6-usage-cache",
  route: "/usage",
  scenario: {
    assistantName: "Pinkie",
    sessionKey: "agent:main:main",
    methodResponses: {
      "sessions.usage": {
        updatedAt: Date.now(),
        startDate: day(-2),
        endDate: day(0),
        sessions: [
          {
            key: "agent:main:cache",
            label: "整理销售数据",
            agentId: "main",
            modelProvider: "openai",
            model: "gpt-5.5",
            updatedAt: Date.now(),
            usage: {
              ...totals,
              activityDates: daily.map((entry) => entry.date),
              dailyBreakdown: daily.map((entry) => ({
                date: entry.date,
                cost: entry.totalCost,
                tokens: entry.totalTokens,
              })),
              messageCounts: messages,
              modelUsage: byModel,
            },
          },
        ],
        totals,
        aggregates: {
          messages,
          tools: { totalCalls: 12, uniqueTools: 1, tools: [{ name: "exec", count: 12 }] },
          byModel,
          byProvider: [
            { provider: "openai", count: 30, totals: gpt },
            { provider: "anthropic", count: 10, totals: opus },
          ],
          byAgent: [{ agentId: "main", totals }],
          byChannel: [],
          daily: daily.map((entry) => ({
            date: entry.date,
            tokens: entry.totalTokens,
            cost: entry.totalCost,
            messages: 13,
            toolCalls: 4,
            errors: 0,
          })),
        },
      },
      "usage.cost": { updatedAt: Date.now(), days: 3, daily, totals },
    },
  },
  setup: async ({ page }) => {
    const blocked = new Set();
    await page.route(BLOCKED, (route) => {
      blocked.add(new URL(route.request().url()).pathname);
      const css = route.request().url().includes(".css");
      return route.fulfill({
        status: 200,
        contentType: css ? "text/css" : "text/javascript",
        body: "",
      });
    });
    await page.reload();
    const panel = page.locator("openclaw-usage-page .pk-cache").first();
    await panel.locator(".pk-cache__row").first().waitFor({ timeout: 30000 });
    // #499 mac-review: native must own window.Pinkie.usageCache and draw exactly one panel.
    const panels = await page.locator("openclaw-usage-page .pk-cache").count();
    const native = await page.evaluate(() =>
      Boolean(window.Pinkie?.usageCache?.[Symbol.for("cle-core.usage-cache.native")]),
    );
    if (panels !== 1 || !native) {
      throw new Error(
        `k6-usage-cache: expected 1 native cache panel, got panels=${panels} native=${native}`,
      );
    }
    await panel.scrollIntoViewIfNeeded();
    if (blocked.size === 0) {
      console.warn("k6-usage-cache: laolao-usage-cache.js/.css were never requested");
    } else {
      console.log(`k6-usage-cache: blocked ${[...blocked].join(", ")}`);
    }
  },
});
