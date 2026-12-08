// Run with: node --import tsx tools/pr-shots/k6-perf.mjs --out shots
// K6: laolao-perf.js (scroll anchors + offscreen parking) migrated into cle-core
// (ui/src/pages/chat/chat-viewport.ts, booted by chat-viewport-boot.ts).
// Stubbed legacy file (200, empty body): laolao-perf.js. The injection has no
// stylesheet; its inline <style> now lives in ui/src/styles/chat/layout.css.
// Every shot asserts the native accessor bridge owns window.__pinkieChatViewport
// and that rows far above the reader are parked (data-pinkie-offscreen).
import assert from "node:assert/strict";
import { captureShots } from "./lib.mjs";

const TURNS = 30;
const BRIDGE = "__pinkieChatViewport";
const now = Date.now();
const historyMessages = [];
for (let i = 1; i <= TURNS; i += 1) {
  historyMessages.push(
    {
      role: "user",
      content: [{ type: "text", text: `第 ${i} 轮：把销售表第 ${i} 周的数据整理一下。` }],
      timestamp: now - (TURNS - i + 1) * 60_000,
    },
    {
      role: "assistant",
      model: "gpt-5.5",
      provider: "openai",
      content: [
        {
          type: "text",
          text: `第 ${i} 周整理好了：订单 ${120 + i} 笔，退款 ${i % 4} 笔。\n\n明细已按地区汇总，异常的几行单独标了出来，需要的话我再画一张趋势图。`,
        },
      ],
      stopReason: "stop",
      timestamp: now - (TURNS - i + 1) * 60_000 + 30_000,
    },
  );
}

const scenario = {
  assistantName: "Pinkie",
  sessionKey: "main",
  models: [{ provider: "openai", id: "gpt-5.5", name: "GPT-5.5" }],
  historyMessages,
  methodResponses: {
    "skills.status": {
      workspaceDir: "/mock/workspace",
      managedSkillsDir: "/mock/skills",
      skills: [],
    },
    "pinkie.session.lineage": { children: {}, states: {}, away: {} },
    "pinkie.session.title.metadata": { rows: {} },
    "exec.approval.list": { approvals: [] },
    "plugin.approval.list": { approvals: [] },
  },
};

async function stubLegacyInjection({ page }) {
  await page.route("**/laolao-perf.js*", (route) =>
    route.fulfill({ status: 200, contentType: "text/javascript", body: "" }),
  );
}

await captureShots({
  name: "k6-perf",
  route: "chat",
  scenario,
  prepare: stubLegacyInjection,
  setup: async ({ page }) => {
    const rows = page.locator(".chat-thread-inner > .chat-group");
    await page.waitForFunction(
      (min) => document.querySelectorAll(".chat-thread-inner > .chat-group").length >= min,
      TURNS,
      { timeout: 30_000 },
    );
    const bridge = await page.evaluate((name) => {
      const slot = Object.getOwnPropertyDescriptor(window, name);
      return {
        accessor: typeof slot?.get === "function",
        keys: Object.keys(window[name] ?? {}).toSorted(),
        legacyPerf: Object.hasOwn(window, "__laolaoPerf"),
      };
    }, BRIDGE);
    assert.equal(bridge.accessor, true, "native accessor bridge must own __pinkieChatViewport");
    assert.equal(bridge.legacyPerf, false, "legacy laolao-perf.js must not be loaded");
    assert.deepEqual(bridge.keys, [
      "capture",
      "dispose",
      "follow",
      "inspect",
      "install",
      "preserve",
      "restore",
    ]);
    // Rows more than 1200px above the reader are parked by the native viewport.
    await page.waitForFunction(
      () => document.querySelectorAll(".chat-group[data-pinkie-offscreen]").length > 0,
      undefined,
      { timeout: 30_000 },
    );
    const inspect = await page.evaluate((name) => window[name].inspect(), BRIDGE);
    assert.ok(inspect.length >= 1 && inspect[0].observed >= TURNS, JSON.stringify(inspect));
    // The latest turn stays fully rendered and visible.
    await rows.last().scrollIntoViewIfNeeded();
    assert.equal(await rows.last().getAttribute("data-pinkie-offscreen"), null);
  },
});
