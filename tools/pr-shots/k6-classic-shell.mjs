import assert from "node:assert/strict";
import { captureShots } from "./lib.mjs";

if ((process.env.SHOTS_MODE || "pinkie") !== "pinkie") {
  console.log("[k6-classic-shell] Skipping: requires SHOTS_MODE=pinkie");
  process.exit(0);
}

const now = Date.now();
const assistantReply = "原生经典壳接线已就绪，顶栏面包屑、底部品牌菜单和右侧工作轨均正常运行。";

const scenario = {
  sessionKey: "agent:project:cs-shot",
  assistantName: "Pinkie",
  models: [{ provider: "openai", id: "gpt-5.5", name: "GPT-5.5" }],
  historyMessages: [
    {
      role: "user",
      content: [{ type: "text", text: "切到项目模式看看经典壳顶栏和侧边栏底部菜单。" }],
      timestamp: now - 60_000,
    },
    {
      role: "assistant",
      content: [{ type: "text", text: assistantReply }],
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
          key: "agent:project:cs-shot",
          agentId: "project",
          kind: "direct",
          label: "经典壳面包屑校验",
          displayName: "经典壳面包屑校验",
          model: "gpt-5.5",
          modelProvider: "openai",
          updatedAt: now,
          lastMessagePreview: "原生经典壳接线已就绪",
        },
      ],
    },
  },
};

await captureShots({
  name: "k6-classic-shell",
  route: "chat",
  scenario,
  widths: [1440, 820],
  async setup({ page }) {
    await page.route(/\/laolao-classic-shell\.js(?:\?|$)/, (route) =>
      route.fulfill({ status: 200, contentType: "application/javascript", body: "" }),
    );
    await page.reload();

    await page.getByText(assistantReply).first().waitFor({ state: "visible", timeout: 30_000 });
    await page
      .locator("#laolao-splash")
      .waitFor({ state: "hidden", timeout: 30_000 })
      .catch(() => {});

    const info = await page.evaluate(() => {
      const shell = window.Pinkie?.classicShell;
      return {
        exists: Boolean(shell),
        frozen: shell ? Object.isFrozen(shell) : false,
        hasRender: typeof shell?.render === "function",
        hasActiveMode: typeof shell?.activeMode === "function",
        hasCloseFooterMenu: typeof shell?.closeFooterMenu === "function",
        flag: document.documentElement.dataset.laolaoClassicShell ?? null,
        mode: typeof shell?.activeMode === "function" ? shell.activeMode() : null,
      };
    });

    assert.equal(info.exists, true, "window.Pinkie.classicShell should exist");
    assert.equal(info.frozen, true, "window.Pinkie.classicShell should be frozen");
    assert.equal(info.hasRender, true, "classicShell.render should be a function");
    assert.equal(info.hasActiveMode, true, "classicShell.activeMode should be a function");
    assert.equal(
      info.hasCloseFooterMenu,
      true,
      "classicShell.closeFooterMenu should be a function",
    );
    assert.equal(info.flag, "1", "documentElement data-laolao-classic-shell should be 1");
    assert.equal(typeof info.mode, "string", "classicShell.activeMode() should return a string");
    assert.ok(info.mode.length > 0, "classicShell.activeMode() should be non-empty");
  },
});
