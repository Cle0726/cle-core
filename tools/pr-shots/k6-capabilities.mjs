import assert from "node:assert/strict";
import { captureShots } from "./lib.mjs";

if ((process.env.SHOTS_MODE || "pinkie") !== "pinkie") {
  console.log("[k6-capabilities] Skipping: requires SHOTS_MODE=pinkie");
  process.exit(0);
}

const SESSION_KEY = "agent:main:cap-shot";
const now = Date.now();
const ASSISTANT_REPLY = "定时任务与连接器面板已就绪，可在设置中查看和管理。";
const CRON_JOB_NAME = "早上的天气";
const CONNECTOR_NAME = "github";

const scenario = {
  sessionKey: SESSION_KEY,
  assistantName: "Pinkie",
  models: [{ provider: "openai", id: "gpt-5.5", name: "GPT-5.5" }],
  historyMessages: [
    {
      role: "user",
      content: [{ type: "text", text: "帮我看看定时任务和连接器的配置。" }],
      timestamp: now - 60_000,
    },
    {
      role: "assistant",
      content: [{ type: "text", text: ASSISTANT_REPLY }],
      model: "gpt-5.5",
      provider: "openai",
      timestamp: now - 30_000,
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
    "sessions.list": {
      sessions: [
        {
          key: SESSION_KEY,
          agentId: "main",
          kind: "direct",
          label: "定时任务与连接器",
          displayName: "定时任务与连接器",
          model: "gpt-5.5",
          modelProvider: "openai",
          updatedAt: now,
        },
      ],
    },
    "cron.list": {
      jobs: [
        {
          id: "j1",
          name: CRON_JOB_NAME,
          enabled: true,
          schedule: { kind: "cron", expr: "0 8 * * *", tz: "Asia/Shanghai" },
          payload: { message: "查一下今天的天气" },
        },
        {
          id: "j2",
          name: "每周复盘提醒",
          enabled: true,
          schedule: { kind: "cron", expr: "0 18 * * 5", tz: "Asia/Shanghai" },
          payload: { message: "提醒我做本周复盘" },
        },
      ],
    },
    "pinkie.cron.targets": { targets: [] },
    "pinkie.connectors.list": {
      servers: [
        {
          name: CONNECTOR_NAME,
          status: "connected",
          enabled: true,
          tools: ["search_issues", "get_pull_request", "list_repositories"],
        },
        {
          name: "notes",
          status: "connected",
          enabled: true,
          tools: ["read_file", "list_directory"],
        },
      ],
    },
  },
};

await captureShots({
  name: "k6-capabilities",
  route: "chat",
  scenario,
  widths: [1440, 820],
  async setup({ page }) {
    await page.route(/\/laolao-capabilities\.js(?:\?|$)/, (route) =>
      route.fulfill({ status: 200, contentType: "application/javascript", body: "" }),
    );
    await page.reload();

    await page.locator("#laolao-session-manager").waitFor({ state: "attached", timeout: 30_000 });
    await page
      .locator("#laolao-splash")
      .waitFor({ state: "hidden", timeout: 15_000 })
      .catch(() => {});
    await page.waitForFunction(
      () => typeof window["__pinkieCapabilities"]?.mount === "function",
      null,
      { timeout: 15_000 },
    );

    const settingsLink = page.locator('a.sidebar-footer-icon[aria-label="设置"]').first();
    if (await settingsLink.isVisible().catch(() => false)) {
      await settingsLink.click();
    } else {
      await page.evaluate(() => {
        document.querySelector('a.sidebar-footer-icon[aria-label="设置"]')?.click();
      });
    }

    await page
      .locator("#laolao-user-settings:not([hidden])")
      .waitFor({ state: "visible", timeout: 15_000 });
    const capabilities = page.locator("#laolao-user-settings [data-pinkie-capabilities]").first();
    await capabilities.waitFor({ state: "visible", timeout: 15_000 });

    await page.waitForFunction(
      ([cronName, connectorName]) => {
        const text =
          document.querySelector("#laolao-user-settings [data-pinkie-capabilities]")?.textContent ||
          "";
        return text.includes(cronName) && text.includes(connectorName);
      },
      [CRON_JOB_NAME, CONNECTOR_NAME],
      { timeout: 15_000 },
    );

    await page.evaluate(() => {
      const scroll = document.querySelector("#laolao-user-settings .pinkie-user-settings__scroll");
      const target = scroll?.querySelector("[data-pinkie-capabilities]");
      target?.scrollIntoView({ block: "start" });
    });

    const text = (await capabilities.textContent()) || "";
    assert.ok(text.includes(CRON_JOB_NAME), "capabilities panel should list the mocked cron job");
    assert.ok(text.includes(CONNECTOR_NAME), "capabilities panel should list the mocked connector");

    const hasResearchBtn = await page.evaluate(
      () => document.querySelector(".laolao-research-btn") !== null,
    );
    assert.equal(hasResearchBtn, false, "no research button should be mounted by this PR");
  },
});
