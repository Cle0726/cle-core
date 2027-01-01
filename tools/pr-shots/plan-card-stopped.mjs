// Run with: node --import tsx tools/pr-shots/plan-card-stopped.mjs --out shots
// The 「工作计划」 card once work stops: nothing spins with no run, a stopped run
// stays stopped while the next message is answered, and rewriting the list
// brings it to the new turn. Every step is asserted in the real chat page.
import assert from "node:assert/strict";
import { captureShots } from "./lib.mjs";

// Pinkie mode only, like the other plan card shots.
if ((process.env.SHOTS_MODE || "pinkie") !== "pinkie") {
  throw new Error("plan-card-stopped.mjs needs SHOTS_MODE=pinkie");
}

const now = Date.now();
const texts = ["读取三个月的订单", "核对退款", "画趋势图", "写结论"];
const planOf = (entries, updatedAt) => ({
  plan: {
    title: "整理销售数据",
    items: entries.map(([text, status], index) => ({ id: `s${index}`, text, status })),
    updatedAt,
  },
});
const first = ["completed", "completed", "in_progress", "pending"];
const scenario = {
  assistantName: "Pinkie",
  sessionKey: "main",
  historyMessages: [
    {
      role: "user",
      content: [{ type: "text", text: "帮我整理最近三个月的销售数据，画个趋势图。" }],
      timestamp: now - 60_000,
    },
    {
      role: "assistant",
      content: [{ type: "text", text: "好的，我先列个计划，然后一步步做。" }],
      timestamp: now - 50_000,
    },
  ],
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
    "pinkie.plan.get": planOf(
      first.map((status, index) => [texts[index], status]),
      now - 40_000,
    ),
  },
};

const CARD = ".chat-thread-inner .chat-group.assistant .chat-group-messages > .pk-plan";

async function cardIn(page, state) {
  const card = page.locator(`${CARD}[data-state="${state}"]`);
  await card.waitFor({ timeout: 30_000 }).catch(async (error) => {
    console.log(await describeThread(page));
    throw error;
  });
  assert.equal(await page.locator(".pk-plan").count(), 1);
  return card;
}

async function assertStopped(page) {
  const card = await cardIn(page, "paused");
  assert.equal(await card.locator(".pk-plan__count").textContent(), "停在 2 / 4");
  const row = card.locator(".pk-plan__item").nth(2);
  assert.equal(await row.getAttribute("data-status"), "paused");
  assert.equal(await row.getAttribute("aria-label"), "停在这一步：画趋势图");
  assert.equal(await card.locator('.pk-plan__item[data-status="in_progress"]').count(), 0);
  return card;
}

// True when the card sits above the last thing the user said.
const aboveLastUserMessage = (page) =>
  page.evaluate(() => {
    const card = document.querySelector(".pk-plan");
    const users = document.querySelectorAll(".chat-thread-inner .chat-group.user");
    const last = users[users.length - 1];
    return Boolean(card.compareDocumentPosition(last) & Node.DOCUMENT_POSITION_FOLLOWING);
  });

async function answeredAfterUser(page) {
  try {
    await page.waitForFunction(
      () => {
        const groups = [
          ...document.querySelectorAll(
            ".chat-thread-inner .chat-group.user, .chat-thread-inner .chat-group.assistant",
          ),
        ].filter((group) => !group.closest(".pinkie-process"));
        return groups.at(-1)?.classList.contains("assistant");
      },
      null,
      { timeout: 30_000 },
    );
  } catch (error) {
    console.log(await describeThread(page));
    throw error;
  }
}

// Printed when a step fails, so the log alone says what the page showed.
const describeThread = (page) =>
  page.evaluate(() =>
    [...document.querySelectorAll(".chat-thread-inner .chat-group, .pk-plan")]
      .map((node) => {
        const state = node.dataset.state ? ` [${node.dataset.state}]` : "";
        const anchors = [node, ...node.querySelectorAll("[data-message-id],[data-message-key]")]
          .flatMap((child) => [child.dataset.messageId, child.dataset.messageKey])
          .filter(Boolean)
          .join(" ");
        const data = Object.keys(node.dataset).join(",");
        const text = node.textContent.replace(/\s+/g, " ").slice(0, 60);
        return `${node.className}${state} {${data}} <${anchors.slice(0, 120)}> :: ${text}`;
      })
      .join("\n"),
  );

// A run the composer did not start, then stopped: it spins, then it does not.
async function runThenStop(page, gateway) {
  await assertStopped(page);
  const run = { runId: "plan-run-1", sessionKey: "main" };
  await gateway.emitGatewayEvent("agent", {
    ...run,
    stream: "lifecycle",
    data: { phase: "start" },
  });
  const card = await cardIn(page, "running");
  assert.equal(await card.locator(".pk-plan__count").textContent(), "2 / 4");
  await gateway.emitGatewayEvent("chat", { ...run, state: "aborted" });
  await assertStopped(page);
}

await captureShots({
  name: "plan-card-stopped",
  route: "chat",
  scenario,
  setup: async ({ page, gateway }) => {
    await runThenStop(page, gateway);
    await page.locator(CARD).scrollIntoViewIfNeeded();
  },
});

await captureShots({
  name: "plan-card-followup",
  route: "chat",
  scenario,
  setup: async ({ page, gateway }) => {
    await runThenStop(page, gateway);
    console.log(`stopped:\n${await describeThread(page)}`);

    // The user adds to the job. Until the list is rewritten it stays stopped above.
    const input = page.locator(".agent-chat__input textarea");
    await input.fill("顺便导出成表格");
    await page.locator(".agent-chat__input .chat-send-btn").first().click();
    const request = await gateway.waitForRequest("chat.send");
    const { sessionKey } = request.params;
    const run = { runId: request.params.idempotencyKey, sessionKey };
    await gateway.patchSession(sessionKey, {
      activeRunIds: [run.runId],
      hasActiveRun: true,
      status: "running",
    });
    await gateway.emitGatewayEvent("agent", {
      ...run,
      stream: "lifecycle",
      data: { phase: "start" },
    });
    const reply = "好，我把导出表格加进清单，接着做。";
    await gateway.emitGatewayEvent("chat", {
      ...run,
      state: "delta",
      deltaText: reply,
      message: {
        role: "assistant",
        content: [{ type: "text", text: reply }],
        timestamp: Date.now(),
      },
    });
    // The new turn has to exist before the rewritten list can move into it.
    await answeredAfterUser(page);
    console.log(`after follow-up:\n${await describeThread(page)}`);
    await assertStopped(page);
    assert.equal(await aboveLastUserMessage(page), true);

    // plan_update writes the longer list: it moves down to this turn and runs.
    await gateway.deferNext("pinkie.plan.get");
    await gateway.emitGatewayEvent("agent", {
      ...run,
      stream: "tool",
      data: { name: "plan_update", phase: "result", toolCallId: "call-plan-2" },
    });
    await page.waitForTimeout(500);
    const added = [
      ...first.map((status, index) => [texts[index], status]),
      ["导出成表格", "pending"],
    ];
    await gateway.resolveDeferred("pinkie.plan.get", planOf(added, Date.now()));
    const card = await cardIn(page, "running").catch(async (error) => {
      console.log(await describeThread(page));
      throw error;
    });
    await page.waitForFunction(() => document.querySelectorAll(".pk-plan__item").length === 5);
    assert.equal(await card.locator(".pk-plan__count").textContent(), "2 / 5");
    assert.equal(await aboveLastUserMessage(page), false);
    await card.scrollIntoViewIfNeeded();
  },
});
