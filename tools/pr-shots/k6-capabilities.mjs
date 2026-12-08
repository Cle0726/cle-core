import assert from "node:assert/strict";
import { captureShots } from "./lib.mjs";

if ((process.env.SHOTS_MODE || "pinkie") !== "pinkie") {
  console.log("[k6-capabilities] Skipping: requires SHOTS_MODE=pinkie");
  process.exit(0);
}

const SESSION_KEY = "agent:main:cap-shot";
const now = Date.now();
const ASSISTANT_REPLY = "深度研究开关已就绪，定时任务和连接器卡片也可以在设置里查看。";

const scenario = {
  sessionKey: SESSION_KEY,
  assistantName: "Pinkie",
  models: [{ provider: "openai", id: "gpt-5.5", name: "GPT-5.5" }],
  historyMessages: [
    {
      role: "user",
      content: [{ type: "text", text: "帮我开启深度研究并查看定时任务配置。" }],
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
          label: "能力与研究开关",
          displayName: "能力与研究开关",
          model: "gpt-5.5",
          modelProvider: "openai",
          updatedAt: now,
        },
      ],
    },
    "pinkie.research.status": { armed: true },
    "pinkie.research.arm": { armed: true },
    "cron.list": {
      jobs: [
        {
          id: "j1",
          name: "早上的天气",
          enabled: true,
          schedule: { kind: "cron", expr: "0 8 * * *", tz: "Asia/Shanghai" },
          payload: { message: "查一下今天的天气" },
        },
      ],
    },
    "pinkie.cron.targets": { targets: [] },
    "pinkie.connectors.list": { servers: [] },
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

    await page
      .getByText(ASSISTANT_REPLY, { exact: false })
      .first()
      .waitFor({ state: "visible", timeout: 30_000 });
    await page
      .locator("#laolao-splash")
      .waitFor({ state: "hidden", timeout: 15_000 })
      .catch(() => {});

    const hasMount = await page.evaluate(
      () => typeof window["__pinkieCapabilities"]?.mount === "function",
    );
    assert.equal(hasMount, true, "__pinkieCapabilities.mount should be bundled into main");

    const researchBtn = page.locator(".laolao-research-btn").first();
    await researchBtn.waitFor({ state: "visible", timeout: 15_000 });
    await page
      .waitForFunction(
        () =>
          document.querySelector(".laolao-research-btn")?.getAttribute("aria-pressed") === "true",
        null,
        { timeout: 15_000 },
      )
      .catch(() => {});

    assert.equal(
      await researchBtn.getAttribute("aria-pressed"),
      "true",
      "research button should reconcile armed state from pinkie.research.status",
    );
    const isOn = await researchBtn.evaluate((el) => el.classList.contains("is-on"));
    assert.equal(isOn, true, "research button should carry the is-on class when armed");
  },
});
