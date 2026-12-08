// K6 composer-tray (laolao-composer-tray.js): the 「工具箱」 button under the
// composer, collapsed and opened, day / night. Run with:
//   node --import tsx tools/pr-shots/k6-composer-tray.mjs --out shots
//
// Blocked in Pinkie mode: laolao-composer-tray.js and laolao-composer-tray.css
// (the injection this PR migrates) are answered with an empty 200, so the
// shots show only what the native tray draws — with the legacy script present
// the native tray stands down. captureShots runs `setup` after the first
// navigation, so the route is installed there and the page reloaded.
import { captureShots } from "./lib.mjs";

const BLOCKED = /\/laolao-composer-tray\.(?:js|css)(?:\?|$)/;

async function blockLegacyTray(page) {
  await page.route(BLOCKED, (route) =>
    route.fulfill({
      status: 200,
      contentType: route.request().url().includes(".css") ? "text/css" : "text/javascript",
      body: "",
    }),
  );
  await page.reload();
}

const now = Date.now();
const sessionKey = "agent:project:dashboard:current";
const scenario = {
  assistantName: "Pinkie",
  sessionKey,
  models: [{ provider: "openai", id: "gpt-5.5", name: "GPT-5.5" }],
  historyMessages: [
    {
      role: "user",
      content: [{ type: "text", text: "帮我整理一下这周的进度。" }],
      timestamp: now - 4000,
    },
    {
      role: "assistant",
      model: "gpt-5.5",
      provider: "openai",
      content: [{ type: "text", text: "好的，这周完成了三项，还剩两项在做。" }],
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
    "pinkie.research.status": { armed: false },
    "pinkie.research.arm": { armed: true },
    "sessions.list": {
      count: 1,
      defaults: { model: "gpt-5.5", modelProvider: "openai", contextTokens: null },
      path: "",
      ts: now,
      sessions: [
        {
          key: sessionKey,
          agentId: "project",
          kind: "direct",
          label: "当前对话",
          displayName: "当前对话",
          model: "gpt-5.5",
          modelProvider: "openai",
          lastMessagePreview: "这周完成了三项",
          updatedAt: now,
        },
      ],
    },
  },
};

async function waitForComposer(page) {
  await page
    .getByText("好的，这周完成了三项，还剩两项在做。", { exact: true })
    .waitFor({ timeout: 30_000 });
  await page.locator(".agent-chat__input .pinkie-tray-btn").waitFor({ timeout: 30_000 });
}

await captureShots({
  name: "k6-composer-tray-collapsed",
  route: "chat",
  scenario,
  async setup({ page }) {
    await blockLegacyTray(page);
    await waitForComposer(page);
  },
});

await captureShots({
  name: "k6-composer-tray-open",
  route: "chat",
  scenario,
  async setup({ page }) {
    await blockLegacyTray(page);
    await waitForComposer(page);
    await page.locator(".agent-chat__input .pinkie-tray-btn").click({ timeout: 30_000 });
    await page.locator('.pinkie-tray .pinkie-tray__row[data-key="research"]').waitFor();
  },
});
