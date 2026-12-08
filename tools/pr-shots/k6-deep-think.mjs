// K6 deep-think (laolao-deep-think.js): the composer 「极致思考」 button, its
// four-tier menu opened, and a tier fixed, day / night. Run with:
//   node --import tsx tools/pr-shots/k6-deep-think.mjs --out shots
//
// Blocked in Pinkie mode: laolao-deep-think.js (the injection this PR
// migrates) is answered with an empty 200, so the shots show only what the
// native boot draws — with the legacy button present the native one stands
// down. captureShots runs `setup` after the first navigation, so the route is
// installed there and the page reloaded.
import assert from "node:assert/strict";
import { captureShots } from "./lib.mjs";

const BLOCKED = /\/laolao-deep-think\.js(?:\?|$)/;
const BTN = ".agent-chat__composer-actions .pinkie-deep-think__btn";
const MENU = "#pinkie-deep-think-menu";

async function blockLegacyDeepThink(page) {
  await page.route(BLOCKED, (route) =>
    route.fulfill({ status: 200, contentType: "text/javascript", body: "" }),
  );
  await page.reload();
}

const now = Date.now();
const sessionKey = "agent:main:current";
const scenario = {
  assistantName: "Pinkie",
  sessionKey,
  models: [{ provider: "openai", id: "gpt-5.5", name: "GPT-5.5" }],
  historyMessages: [
    {
      role: "user",
      content: [{ type: "text", text: "帮我把这份方案从头到尾审一遍。" }],
      timestamp: now - 4000,
    },
    {
      role: "assistant",
      model: "gpt-5.5",
      provider: "openai",
      content: [{ type: "text", text: "好的，我先列出要核对的几处，再逐条给证据。" }],
      stopReason: "stop",
      timestamp: now - 2000,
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
    "pinkie.deepThink.arm": { armed: true },
    "pinkie.deepThink.disarm": {},
    "chat.abort": {},
    "sessions.list": {
      count: 1,
      defaults: { model: "gpt-5.5", modelProvider: "openai", contextTokens: null },
      path: "",
      ts: now,
      sessions: [
        {
          key: sessionKey,
          agentId: "main",
          kind: "direct",
          label: "当前对话",
          displayName: "当前对话",
          model: "gpt-5.5",
          modelProvider: "openai",
          lastMessagePreview: "逐条给证据",
          updatedAt: now,
        },
      ],
    },
  },
};

async function waitForComposer(page) {
  await page
    .getByText("好的，我先列出要核对的几处，再逐条给证据。", { exact: true })
    .waitFor({ timeout: 30_000 });
  await page.locator(BTN).waitFor({ timeout: 30_000 });
  assert.equal(await page.locator(".laolao-deep-think-btn").count(), 0, "legacy button blocked");
}

async function openMenu(page) {
  await page.locator(BTN).click({ timeout: 30_000 });
  await page.locator(MENU).waitFor();
  assert.equal(await page.locator(BTN).getAttribute("aria-expanded"), "true");
  assert.equal(await page.locator(`${MENU} .pinkie-deep-think__item`).count(), 4);
}

await captureShots({
  name: "k6-deep-think-idle",
  route: "chat",
  scenario,
  async setup({ page }) {
    await blockLegacyDeepThink(page);
    await waitForComposer(page);
  },
});

await captureShots({
  name: "k6-deep-think-open",
  route: "chat",
  scenario,
  async setup({ page }) {
    await blockLegacyDeepThink(page);
    await waitForComposer(page);
    await openMenu(page);
  },
});

await captureShots({
  name: "k6-deep-think-selected",
  route: "chat",
  scenario,
  async setup({ page }) {
    await blockLegacyDeepThink(page);
    await waitForComposer(page);
    await openMenu(page);
    await page.locator(`${MENU} .pinkie-deep-think__item[data-tier="full"]`).click();
    await page.locator(MENU).waitFor({ state: "detached" });
    assert.equal(await page.locator(BTN).getAttribute("data-tier"), "full");
    assert.equal(await page.locator(BTN).getAttribute("aria-pressed"), "true");
    assert.equal(
      await page.evaluate(() => window.Pinkie?.deepThink?.getTier()),
      "full",
      "tier fixed through window.Pinkie.deepThink",
    );
    // Reopen so the shot shows the checked tier in the menu.
    await openMenu(page);
    assert.equal(
      await page
        .locator(`${MENU} .pinkie-deep-think__item[data-tier="full"]`)
        .getAttribute("aria-checked"),
      "true",
    );
  },
});
