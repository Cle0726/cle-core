import assert from "node:assert/strict";
import { captureShots } from "./lib.mjs";

if ((process.env.SHOTS_MODE || "pinkie") !== "pinkie") {
  console.log("[k6-artifacts] Skipping: requires SHOTS_MODE=pinkie");
  process.exit(0);
}

const now = Date.now();
const sessionKey = "agent:main:art-shot";
const assistantReply = "作品已经整理好放进作品库，点开就能按版本预览或导出。";

const REQUIRED_API = [
  "open",
  "close",
  "openViewer",
  "openProjectSettings",
  "openShortcuts",
  "shortcutGroups",
  "refreshCards",
];

const scenario = {
  sessionKey,
  assistantName: "Pinkie",
  models: [{ provider: "openai", id: "gpt-5.5", name: "GPT-5.5" }],
  historyMessages: [
    {
      role: "user",
      content: [
        {
          type: "text",
          text: "帮我看一下刚才生成的季度复盘 HTML 页面和产品路线图说明文档，整理好方便我预览。",
        },
      ],
      timestamp: now - 180_000,
    },
    {
      role: "assistant",
      content: [{ type: "text", text: assistantReply }],
      timestamp: now - 170_000,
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
          key: sessionKey,
          agentId: "main",
          kind: "direct",
          label: "作品库预览",
          displayName: "作品库预览",
          model: "gpt-5.5",
          modelProvider: "openai",
          updatedAt: now,
        },
      ],
    },
    "pinkie.artifacts.list": {
      ok: true,
      cursor: null,
      items: [
        {
          id: "art-1",
          kind: "html",
          title: "季度复盘看板",
          filename: "dashboard.html",
          path: "/mock/workspace/dashboard.html",
          bytes: 4280,
          updatedAt: now - 120_000,
          sessionKey,
          agentId: "main",
          version: 2,
          versions: [
            { v: 1, bytes: 3900, createdAt: now - 3600_000 },
            { v: 2, bytes: 4280, createdAt: now - 120_000 },
          ],
        },
        {
          id: "art-2",
          kind: "doc",
          title: "产品路线图说明",
          filename: "roadmap.md",
          path: "/mock/workspace/roadmap.md",
          bytes: 2150,
          updatedAt: now - 600_000,
          sessionKey,
          agentId: "main",
          version: 1,
          versions: [{ v: 1, bytes: 2150, createdAt: now - 600_000 }],
        },
      ],
    },
    "pinkie.artifacts.read": {
      ok: true,
      kind: "html",
      mime: "text/html",
      text: "<!doctype html><html><body style='font-family:sans-serif;padding:16px;background:#fff8fb;color:#4a2a3b'><h3>季度复盘看板</h3><p>完成率 94%</p></body></html>",
    },
  },
};

await captureShots({
  name: "k6-artifacts",
  route: "chat",
  scenario,
  widths: [1440, 820],
  async setup({ page }) {
    await page.route(/\/laolao-artifacts\.js(?:\?|$)/, (route) =>
      route.fulfill({ status: 200, contentType: "application/javascript", body: "" }),
    );
    await page.route(/\/laolao-artifacts\.css(?:\?|$)/, (route) =>
      route.fulfill({ status: 200, contentType: "text/css", body: "" }),
    );

    await page.reload();

    await page.getByText(assistantReply).first().waitFor({ state: "visible", timeout: 30_000 });
    await page
      .locator("#laolao-splash")
      .waitFor({ state: "hidden", timeout: 10_000 })
      .catch(() => {});

    const api = await page.evaluate((names) => {
      const art = window.PinkieArtifacts;
      if (!art) {
        return null;
      }
      return {
        frozen: Object.isFrozen(art),
        missing: names.filter((key) => !(key in art)),
      };
    }, REQUIRED_API);
    assert.ok(api, "window.PinkieArtifacts should exist");
    assert.equal(api.frozen, true, "window.PinkieArtifacts should be frozen");
    assert.deepEqual(api.missing, [], "window.PinkieArtifacts should expose the full API");

    await page.evaluate(() => {
      window.PinkieArtifacts?.open?.();
    });

    await page.locator(".pinkie-art-page").first().waitFor({ state: "visible", timeout: 15_000 });
    await page.waitForFunction(
      () => document.querySelectorAll(".pinkie-art-card").length >= 2,
      null,
      { timeout: 15_000 },
    );

    const headDisplay = await page
      .locator(".pinkie-art-page__head")
      .first()
      .evaluate((el) => getComputedStyle(el).display);
    assert.equal(headDisplay, "flex", "native artifacts.css should style .pinkie-art-page__head");

    const pageText = (await page.locator(".pinkie-art-page").first().textContent()) ?? "";
    assert.ok(pageText.includes("季度复盘看板"), "作品库 should list 季度复盘看板");
    assert.ok(pageText.includes("产品路线图说明"), "作品库 should list 产品路线图说明");
  },
});
