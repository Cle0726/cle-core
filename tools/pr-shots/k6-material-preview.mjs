import assert from "node:assert/strict";
import { captureShots } from "./lib.mjs";

if ((process.env.SHOTS_MODE || "pinkie") !== "pinkie") {
  console.log("[k6-material-preview] Skipping: requires SHOTS_MODE=pinkie");
  process.exit(0);
}

const now = Date.now();
const assistantReply =
  "需求文档已准备就绪，可以在右侧资料栏点开预览面板，支持缩放和快速定位源文件。";
const requiredMethods = [
  "openPreview",
  "closePreview",
  "decorateRail",
  "decorateDeliveries",
  "showActionMenu",
];

const scenario = {
  sessionKey: "agent:project:mp-shot",
  assistantName: "Pinkie",
  models: [{ provider: "openai", id: "gpt-5.5", name: "GPT-5.5" }],
  historyMessages: [
    {
      role: "user",
      content: [{ type: "text", text: "帮我整理一下项目里的需求文档，方便我在右侧栏直接预览。" }],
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
          label: "资料预览面板",
          displayName: "资料预览面板",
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
  async setup({ page }) {
    await page.route(/\/laolao-material-preview\.js(?:\?|$)/, (route) =>
      route.fulfill({ status: 200, contentType: "application/javascript", body: "" }),
    );
    await page.route(/\/laolao-material-preview\.css(?:\?|$)/, (route) =>
      route.fulfill({ status: 200, contentType: "text/css", body: "" }),
    );
    await page.reload();

    await page.getByText(assistantReply).first().waitFor({ state: "visible", timeout: 30_000 });
    await page
      .locator("#laolao-splash")
      .waitFor({ state: "hidden" })
      .catch(() => undefined);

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
      const htmlDoc =
        "<!doctype html><html><body style='font-family:sans-serif;padding:18px;background:#fff8fb;color:#4a2a3b'><h3>产品资料预览</h3><p>支持 Markdown / PDF / 图片 / 音视频，拖拽左下角可调节面板尺寸。</p></body></html>";
      window.Pinkie.materialPreview.openPreview(
        null,
        { path: "/mock/workspace/design-spec.html", name: "design-spec.html", kind: "html" },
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
    assert.equal(display, "flex", "native material-preview.css should style the panel");

    const text = (await panel.textContent()) ?? "";
    assert.ok(text.includes("design-spec.html"), "preview panel should show the file name");

    const errorCount = await page.locator(".laolao-material-preview__error").count();
    assert.equal(errorCount, 0, "preview panel should not show an error");
  },
});
