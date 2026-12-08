import { captureShots } from "./lib.mjs";

if ((process.env.SHOTS_MODE || "pinkie") !== "pinkie") {
  console.log("k6-web-gpt-collab: skipped (SHOTS_MODE is not pinkie)");
  process.exit(0);
}

const sessionKey = "agent:project:web-gpt-shot";
const now = Date.now();

const historyMessages = [
  {
    role: "user",
    content: [
      {
        type: "text",
        text: "我在网页 GPT 那边起草了一份架构草稿，帮我把 composer 原生发送路径和协作面板的状态同步方案对一下。",
      },
    ],
    timestamp: now - 120_000,
  },
  {
    role: "assistant",
    content: [
      {
        type: "text",
        text: "好的，我已经把草稿里的组件边界和原生发送钩子整理成问题发给网页 GPT 复核。它回复说边界划分合理，发送路径直接复用 composer 的原生钩子即可，状态同步走活动记录轮询，可以直接进入实现。",
      },
    ],
    timestamp: now - 15_000,
  },
];

const scriptTagPattern =
  /<script\b[^>]*\bsrc=["'][^"']*\/laolao-web-gpt-collab\.js[^"']*["'][^>]*>\s*<\/script>/gi;

await captureShots({
  name: "k6-web-gpt-collab",
  route: "chat",
  scenario: {
    sessionKey,
    assistantName: "Pinkie",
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
      "sessions.list": {
        sessions: [
          {
            key: sessionKey,
            sessionKey,
            agentId: "project",
            label: "网页 GPT 协作面板",
            lastMessagePreview: "已完成网页 GPT 协作记录同步",
            updatedAt: now - 15_000,
          },
        ],
      },
      "pinkie.webGpt.connection.get": {
        ok: true,
        workspace: "/mock/workspace",
        accountIdentity: "pinkie@example.com",
        bridge: { running: true, publicReady: true, connectorName: "Pinkie Bridge" },
        started: { mcpUrl: "https://bridge.example.test/mcp", connectorName: "Pinkie Bridge" },
      },
      "pinkie.webGpt.activity.get": {
        ok: true,
        total: 2,
        offset: 0,
        limit: 20,
        items: [
          {
            id: "ev-1",
            stage: "received",
            label: "收到回复",
            text: "已核对组件边界与原生发送钩子，可直接进入实现。",
            at: now - 20_000,
          },
          {
            id: "ev-2",
            stage: "sent",
            label: "已发送",
            text: "请帮我复核 composer 原生发送路径与状态同步。",
            at: now - 45_000,
          },
        ],
      },
    },
  },
  async prepare({ page }) {
    // The legacy injection must stay out: the built-in collab module is under test.
    await page.route(/\/laolao-web-gpt-collab\.js(?:\?|$)/, (route) =>
      route.fulfill({ status: 200, contentType: "text/javascript", body: "" }),
    );
    await page.route("**/*", async (route) => {
      if (route.request().resourceType() !== "document") {
        return route.fallback();
      }
      const response = await route.fetch();
      const body = (await response.text()).replace(scriptTagPattern, "");
      await route.fulfill({ response, body });
    });
  },
  async setup({ page }) {
    await page
      .getByText("已完成网页 GPT 协作记录同步")
      .or(page.locator(".agent-chat__composer-actions"))
      .first()
      .waitFor({ state: "visible", timeout: 30_000 });
    await page
      .locator("#laolao-splash")
      .waitFor({ state: "hidden", timeout: 15_000 })
      .catch(() => {});

    const legacyScript = await page.evaluate(
      () => document.querySelector('script[src*="/laolao-web-gpt-collab.js"]') !== null,
    );
    if (legacyScript) {
      throw new Error("legacy laolao-web-gpt-collab.js script is still injected");
    }

    const api = await page.evaluate(() => ({
      exists: Boolean(window.Pinkie?.webGptCollab),
      frozen: window.Pinkie?.webGptCollab ? Object.isFrozen(window.Pinkie.webGptCollab) : false,
    }));
    if (!api.exists) {
      throw new Error("window.Pinkie.webGptCollab is missing");
    }
    if (!api.frozen) {
      throw new Error("window.Pinkie.webGptCollab is not frozen");
    }

    await page
      .locator(".agent-chat__composer-actions .laolao-web-gpt-collab")
      .first()
      .waitFor({ state: "visible", timeout: 30_000 });

    await page.evaluate(() => window.Pinkie.webGptCollab.openPanel());
    await page
      .locator(".laolao-web-gpt-panel:not([hidden])")
      .first()
      .waitFor({ state: "visible", timeout: 30_000 });
    await page.waitForFunction(
      () => {
        const panel = document.querySelector(".laolao-web-gpt-panel");
        if (!panel || panel.hidden) {
          return false;
        }
        const text = panel.textContent || "";
        return (
          panel.querySelectorAll(".laolao-web-gpt-event").length >= 2 &&
          text.includes("已连接") &&
          text.includes("收到回复")
        );
      },
      undefined,
      { timeout: 30_000 },
    );
  },
  widths: [1440, 820],
});
