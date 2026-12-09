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
        text: "我把下季度的产品发布计划草稿放在网页 GPT 那边了，帮我对一下时间线和里程碑安排。",
      },
    ],
    timestamp: now - 120_000,
  },
  {
    role: "assistant",
    content: [
      {
        type: "text",
        text: "好的，已经把草稿里的关键时间线和里程碑整理后发给网页 GPT 复核。它回复说节奏安排合理，建议把内测反馈窗口提前两天，可以直接按新版排期推进。",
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
            label: "下季度发布排期",
            lastMessagePreview: "已核对下季度发布时间线与里程碑",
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
      // Matches CollabActivityPage in ui/src/lib/composer-extensions/web-gpt-collab.ts.
      "pinkie.webGpt.activity.get": {
        page: 0,
        pageSize: 20,
        total: 2,
        entries: [
          {
            stage: "received",
            title: "收到回复",
            detail: "时间线节奏合理，建议内测反馈窗口提前两天。",
            sessionKey,
            at: now - 20_000,
          },
          {
            stage: "sent",
            title: "已发送",
            detail: "请帮忙复核下季度产品发布计划的时间线与里程碑。",
            sessionKey,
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
      .getByText("已核对下季度发布时间线与里程碑")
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

    // Inactive composer tools are tucked into the tray (display: none), so only require mounting.
    const collabSelector = ".agent-chat__composer-actions .laolao-web-gpt-collab";
    const collabButton = page.locator(collabSelector).first();
    await collabButton.waitFor({ state: "attached", timeout: 30_000 });
    const ariaLabel = (await collabButton.getAttribute("aria-label"))?.trim();
    if (!ariaLabel) {
      throw new Error("web GPT collab button is missing an aria-label");
    }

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
