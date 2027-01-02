// Run with: node --import tsx tools/pr-shots/k6-plan.mjs --out shots
// K6: the 「工作计划」 card migrated from laolao-plan.js into cle-core
// (ui/src/pages/chat/plan-card-dom.ts, painted from chat-pane via the K6-15
// plan-controller). The installed Pinkie bundle still ships the legacy
// injection, so before navigation this one file is answered with 200 and an
// empty body (see stubLegacyInjection):
//   - laolao-plan.js
// No other injection is blocked (the .pk-plan styles stay in laolao-rich.css).
// Every shot asserts the legacy bridge (window.__pinkiePlan) is absent.
import assert from "node:assert/strict";
import { captureShots } from "./lib.mjs";

// Pinkie mode only: the card's styles ship in the Pinkie laolao-rich.css.
if ((process.env.SHOTS_MODE || "pinkie") !== "pinkie") {
  throw new Error("k6-plan.mjs needs SHOTS_MODE=pinkie");
}

const now = Date.now();
const historyMessages = [
  {
    role: "user",
    content: [{ type: "text", text: "帮我整理最近三个月的销售数据，画个趋势图。" }],
    timestamp: now - 6000,
  },
  {
    role: "assistant",
    content: [{ type: "text", text: "好的，我先列个计划，然后一步步做。" }],
    timestamp: now - 5000,
  },
];

function scenario(statuses) {
  const texts = ["读取三个月的订单", "核对退款", "画趋势图", "写结论"];
  return {
    assistantName: "Pinkie",
    sessionKey: "main",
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
      "pinkie.plan.get": {
        plan: {
          title: "整理销售数据",
          items: statuses.map((status, index) => ({ id: `s${index}`, text: texts[index], status })),
          updatedAt: now,
        },
      },
    },
  };
}

async function stubLegacyInjection({ page }) {
  await page.route("**/laolao-plan.js*", (route) =>
    route.fulfill({ status: 200, contentType: "text/javascript", body: "" }),
  );
}

async function waitForNativeCard(page) {
  const card = page.locator(
    ".chat-thread-inner .chat-group.assistant .chat-group-messages > .pk-plan",
  );
  await card.waitFor({ timeout: 30_000 });
  const legacy = await page.evaluate(() => Object.hasOwn(window, "__pinkiePlan"));
  assert.equal(legacy, false, "legacy laolao-plan.js bridge must not be loaded");
  assert.equal(await page.locator(".pk-plan").count(), 1);
  return card;
}

await captureShots({
  name: "k6-plan-running",
  route: "chat",
  scenario: scenario(["completed", "completed", "in_progress", "pending"]),
  prepare: stubLegacyInjection,
  setup: async ({ page, gateway }) => {
    const card = await waitForNativeCard(page);
    // The card only runs while a run does; with none it shows where work stopped.
    await gateway.emitGatewayEvent("agent", {
      runId: "plan-run",
      sessionKey: "main",
      stream: "lifecycle",
      data: { phase: "start" },
    });
    await page.locator('.pk-plan[data-state="running"]').waitFor({ timeout: 30_000 });
    assert.equal(await card.getAttribute("data-state"), "running");
    assert.equal(await card.locator(".pk-plan__count").textContent(), "2 / 4");
    assert.equal(await card.locator(".pk-plan__item").count(), 4);
    await card.scrollIntoViewIfNeeded();
  },
});

await captureShots({
  name: "k6-plan-done",
  route: "chat",
  scenario: scenario(["completed", "completed", "completed", "completed"]),
  widths: [1440],
  prepare: stubLegacyInjection,
  setup: async ({ page }) => {
    const card = await waitForNativeCard(page);
    assert.equal(await card.getAttribute("data-state"), "done");
    assert.equal(
      await card.locator(".pk-plan__title").textContent(),
      "整理销售数据 · 4 项都完成了",
    );
    assert.match((await card.getAttribute("class")) ?? "", /is-folded/);
    await card.scrollIntoViewIfNeeded();
  },
});
