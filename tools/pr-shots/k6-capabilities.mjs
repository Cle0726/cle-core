import assert from "node:assert/strict";
import { captureShots } from "./lib.mjs";

if ((process.env.SHOTS_MODE || "pinkie") !== "pinkie") {
  console.log("[k6-capabilities] Skipping: requires SHOTS_MODE=pinkie");
  process.exit(0);
}

const SESSION_KEY = "agent:main:cap-shot";
const now = Date.now();
const ASSISTANT_REPLY =
  "已核对早间天气提醒和 GitHub 连接器配置，稍后可以在设置里直接调整运行频率。";
const CRON_JOB_NAME = "早上的天气";
// connector-panel.ts renders the recipe title ("GitHub") for server.name === "github".
const CONNECTOR_ID = "github";
const CONNECTOR_DISPLAY = "GitHub";

let legacyBlocked = 0;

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
          name: CONNECTOR_ID,
          url: "https://api.github.com/mcp",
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

const PANEL_ARGS = [CRON_JOB_NAME, CONNECTOR_ID, CONNECTOR_DISPLAY];

function readPanel([cronName, connectorId, connectorDisplay]) {
  const root = document.querySelector("#laolao-user-settings [data-pinkie-capabilities]");
  const hasJob = Array.from(root?.querySelectorAll(".pk-job") ?? []).some((el) =>
    (el.textContent || "").includes(cronName),
  );
  const conn = root?.querySelector(`.pk-conn[data-name="${connectorId}"]`);
  const hasConn = (conn?.textContent || "").includes(connectorDisplay);
  return { hasJob, hasConn };
}

await captureShots({
  name: "k6-capabilities",
  route: "chat",
  scenario,
  widths: [1440, 820],
  async prepare({ page }) {
    await page.route(/\/laolao-capabilities\.js(?:\?|$)/, (route) => {
      legacyBlocked += 1;
      return route.fulfill({ status: 200, contentType: "application/javascript", body: "" });
    });
  },
  async setup({ page }) {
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

    assert.ok(legacyBlocked >= 1, "legacy laolao-capabilities.js must be intercepted");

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
      ([cronName, connectorId, connectorDisplay]) => {
        const root = document.querySelector("#laolao-user-settings [data-pinkie-capabilities]");
        const hasJob = Array.from(root?.querySelectorAll(".pk-job") ?? []).some((el) =>
          (el.textContent || "").includes(cronName),
        );
        const conn = root?.querySelector(`.pk-conn[data-name="${connectorId}"]`);
        return hasJob && (conn?.textContent || "").includes(connectorDisplay);
      },
      PANEL_ARGS,
      { timeout: 15_000 },
    );

    await page.evaluate(() => {
      const scroll = document.querySelector("#laolao-user-settings .pinkie-user-settings__scroll");
      const target = scroll?.querySelector("[data-pinkie-capabilities]");
      target?.scrollIntoView({ block: "start" });
    });

    const { hasJob, hasConn } = await page.evaluate(readPanel, PANEL_ARGS);
    assert.ok(hasJob, `capabilities panel should list the mocked cron job "${CRON_JOB_NAME}"`);
    assert.ok(
      hasConn,
      `capabilities panel should render connector "${CONNECTOR_ID}" as "${CONNECTOR_DISPLAY}"`,
    );

    // #479 mounts .laolao-research-btn on the chat composer; it must not leak into this panel.
    const panelHasResearchBtn = await page.evaluate(
      () =>
        document.querySelector(
          "#laolao-user-settings [data-pinkie-capabilities] .laolao-research-btn",
        ) !== null,
    );
    assert.equal(
      panelHasResearchBtn,
      false,
      "capabilities panel must not contain a research button",
    );
  },
});
