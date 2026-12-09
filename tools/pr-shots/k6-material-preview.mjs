import assert from "node:assert/strict";
import { captureShots } from "./lib.mjs";

if ((process.env.SHOTS_MODE || "pinkie") !== "pinkie") {
  console.log("[k6-material-preview] Skipping: requires SHOTS_MODE=pinkie");
  process.exit(0);
}

const now = Date.now();
const assistantReply =
  "整理好了，几份零散的说明已合成一份 requirements.html，先在右边帮你打开了，你看看还有哪里要补。";
const requiredMethods = [
  "openPreview",
  "closePreview",
  "decorateRail",
  "decorateDeliveries",
  "showActionMenu",
];
const legacyHits = { js: 0, css: 0 };

const scenario = {
  sessionKey: "agent:project:mp-shot",
  assistantName: "Pinkie",
  models: [{ provider: "openai", id: "gpt-5.5", name: "GPT-5.5" }],
  historyMessages: [
    {
      role: "user",
      content: [{ type: "text", text: "帮我整理一下项目里的需求文档，我想在右边直接看。" }],
      timestamp: now - 60_000,
    },
    {
      role: "assistant",
      content: [{ type: "text", text: assistantReply }],
      timestamp: now - 30_000,
      model: "gpt-5.5",
      provider: "openai",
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
          key: "agent:project:mp-shot",
          agentId: "project",
          kind: "direct",
          label: "整理需求文档",
          displayName: "整理需求文档",
          model: "gpt-5.5",
          modelProvider: "openai",
          updatedAt: now,
        },
      ],
    },
  },
};

await captureShots({
  name: "k6-material-preview",
  route: "chat",
  scenario,
  widths: [1440, 820],
  async prepare({ page }) {
    legacyHits.js = 0;
    legacyHits.css = 0;
    await page.route(/\/laolao-material-preview\.js(?:\?|$)/, (route) => {
      legacyHits.js += 1;
      return route.fulfill({ status: 200, contentType: "application/javascript", body: "" });
    });
    await page.route(/\/laolao-material-preview\.css(?:\?|$)/, (route) => {
      legacyHits.css += 1;
      return route.fulfill({ status: 200, contentType: "text/css", body: "" });
    });
  },
  async setup({ page }) {
    await page
      .getByText("先在右边帮你打开了")
      .first()
      .waitFor({ state: "visible", timeout: 30_000 });
    await page
      .locator("#laolao-splash")
      .waitFor({ state: "hidden" })
      .catch(() => undefined);

    assert.ok(legacyHits.js >= 1, "legacy /laolao-material-preview.js should be intercepted");
    assert.ok(legacyHits.css >= 1, "legacy /laolao-material-preview.css should be intercepted");

    const api = await page.evaluate((methods) => {
      const preview = window.Pinkie?.materialPreview;
      if (!preview) {
        return { exists: false, frozen: false, missing: methods };
      }
      return {
        exists: true,
        frozen: Object.isFrozen(preview),
        missing: methods.filter((method) => typeof preview[method] !== "function"),
      };
    }, requiredMethods);
    assert.equal(api.exists, true, "window.Pinkie.materialPreview should exist");
    assert.equal(api.frozen, true, "window.Pinkie.materialPreview should be frozen");
    assert.deepEqual(api.missing, [], "materialPreview should expose all required methods");

    await page.evaluate(() => {
      const htmlDoc = [
        "<!doctype html><html lang='zh-CN'><head><meta charset='utf-8'><title>需求说明</title></head>",
        "<body style='font-family:sans-serif;line-height:1.6;padding:20px 24px;color:#333'>",
        "<h2>会员积分改版需求说明</h2>",
        "<p style='color:#888'>版本 v0.3 · 更新于 12 月 7 日</p>",
        "<h3>一、背景</h3>",
        "<p>现有积分规则分散在三个页面，用户经常问不清楚怎么攒、怎么用。这次改版把规则集中到一个页面。</p>",
        "<h3>二、范围</h3>",
        "<ul><li>积分获取：下单、评价、签到</li><li>积分使用：抵扣运费、兑换优惠券</li><li>积分过期提醒</li></ul>",
        "<h3>三、待确认</h3>",
        "<p>签到积分是否保留连续签到加成，需要和运营再对一下。</p>",
        "</body></html>",
      ].join("");
      window.Pinkie.materialPreview.openPreview(
        null,
        { path: "/mock/workspace/docs/requirements.html", name: "requirements.html", kind: "html" },
        {
          ok: true,
          kind: "html",
          url: `data:text/html;charset=utf-8,${encodeURIComponent(htmlDoc)}`,
        },
      );
    });

    const panel = page.locator(".laolao-material-preview").first();
    await page
      .locator(".laolao-material-preview iframe.laolao-material-preview__document")
      .first()
      .waitFor({ state: "visible", timeout: 10_000 });

    const display = await panel.evaluate((element) => getComputedStyle(element).display);
    assert.equal(display, "grid", "native material-preview.css should style the panel");

    const text = (await panel.textContent()) ?? "";
    assert.ok(text.includes("requirements.html"), "preview panel should show the file name");

    const errorCount = await page.locator(".laolao-material-preview__error").count();
    assert.equal(errorCount, 0, "preview panel should not show an error");
  },
});
