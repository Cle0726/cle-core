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
    // Page errors go into the timeout dump: a throw in a render hook would skip registration.
    const pageErrors = [];
    page.on("pageerror", (error) => pageErrors.push(String(error?.message ?? error).slice(0, 300)));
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
    // Every .chat-thread-inner on the page (a hidden or split pane may render
    // one too), so a timeout says which thread the controllers are watching.
    const geometry = () =>
      page.evaluate((name) => {
        const inners = [...document.querySelectorAll(".chat-thread-inner")].map((inner) => {
          const thread = inner.closest(".chat-thread");
          return {
            groups: [...inner.children].filter((el) => el.classList.contains("chat-group")).length,
            visible: inner.getClientRects().length > 0,
            pane: inner.closest("openclaw-chat-pane")?.getAttribute("pane-id") ?? null,
            thread: thread && {
              clientHeight: thread.clientHeight,
              scrollHeight: thread.scrollHeight,
              scrollTop: thread.scrollTop,
              overflowY: getComputedStyle(thread).overflowY,
            },
          };
        });
        return {
          inspect: window[name].inspect(),
          inners,
          panes: document.querySelectorAll("openclaw-chat-pane").length,
          parked: document.querySelectorAll(".chat-group[data-pinkie-offscreen]").length,
          scroller: document.scrollingElement?.scrollHeight,
        };
      }, BRIDGE);
    // Wait for a native controller to have every row of the thread registered,
    // and for Pinkie's startup to settle, before expecting any parking.
    try {
      await page.waitForFunction(
        ({ name, min }) => window[name].inspect().some((c) => c.observed >= min),
        { name: BRIDGE, min: TURNS },
        { timeout: 30_000 },
      );
    } catch (error) {
      const dump = { ...(await geometry()), pageErrors: pageErrors.slice(0, 8) };
      throw new Error(`rows not registered: ${JSON.stringify(dump)}`, {
        cause: error,
      });
    }
    await page.locator("#laolao-splash").waitFor({ state: "hidden", timeout: 30_000 });
    // Put the reader at the bottom of the thread that holds the turns (the
    // IntersectionObserver root), so rows more than 1200px above it are parked.
    await page.evaluate(() => {
      const inner = [...document.querySelectorAll(".chat-thread-inner")].toSorted(
        (a, b) => b.children.length - a.children.length,
      )[0];
      const thread = inner?.closest(".chat-thread");
      if (thread) {
        thread.scrollTop = thread.scrollHeight;
      }
    });
    try {
      await page.waitForFunction(
        () => document.querySelectorAll(".chat-group[data-pinkie-offscreen]").length > 0,
        undefined,
        { timeout: 15_000 },
      );
    } catch (error) {
      throw new Error(`no row parked: ${JSON.stringify(await geometry())}`, { cause: error });
    }
    const inspect = (await geometry()).inspect;
    assert.ok(
      inspect.some((c) => c.observed >= TURNS),
      JSON.stringify(inspect),
    );
    // The latest turn stays fully rendered and visible.
    await rows.last().scrollIntoViewIfNeeded();
    assert.equal(await rows.last().getAttribute("data-pinkie-offscreen"), null);
  },
});
