// Run with: node --import tsx tools/pr-shots/k6-link-viewer.mjs --out shots
// K6: laolao-link-viewer.js migrated into cle-core: preview dialog
// (ui/src/pages/chat/link-viewer-preview.ts), rail globe launcher
// (components/chat-session-workspace.ts) and the attachment-video action, all
// driven by link-viewer-controller.ts; styles in ui/src/styles/chat/link-viewer.css.
// Stubbed legacy file (200, empty body): laolao-link-viewer.js. The injection
// ships no .css of its own; its dialog rules sit in laolao-theme.css (identical
// to the migrated copy) and cannot be blanked without dropping the whole skin.
// Every shot asserts exactly one launcher, rendered by cle-core (no legacy
// <style> tag), and the native preview showing the linked page in its iframe.
//
// The 5s fallback panel is not shot: Chromium fires `load` for the initial
// about:blank as soon as the iframe is inserted (the injection inserts before
// setting src too), so the preview is already "loaded" when the timer runs
// (run 47973501878: open dialog, blank iframe, fallback hidden). The fallback
// path is covered by link-viewer-preview.test.ts.
import assert from "node:assert/strict";
import { captureShots } from "./lib.mjs";

if ((process.env.SHOTS_MODE || "pinkie") !== "pinkie") {
  // The preview and launcher are Pinkie-only (html[data-laolao-mode]).
  throw new Error("k6-link-viewer.mjs needs SHOTS_MODE=pinkie");
}

const REPORT = "https://report.example/q3";
const REPORT_TITLE = "第三季度销售报告";
const REPORT_PAGE = `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>${REPORT_TITLE}</title>
<style>body{font:15px/1.6 system-ui,sans-serif;margin:32px 40px;color:#222;background:#fff}
h1{font-size:22px;margin:0 0 16px}table{border-collapse:collapse;min-width:360px}
th,td{border:1px solid #ddd;padding:6px 12px;text-align:left}th{background:#f4f4f4}</style></head>
<body><h1>${REPORT_TITLE}</h1><table><tr><th>月份</th><th>订单</th><th>金额</th></tr>
<tr><td>7 月</td><td>412</td><td>¥86,300</td></tr><tr><td>8 月</td><td>455</td><td>¥91,800</td></tr>
<tr><td>9 月</td><td>498</td><td>¥102,400</td></tr></table></body></html>`;
const now = Date.now();
const scenario = {
  assistantName: "Pinkie",
  sessionKey: "main",
  models: [{ provider: "openai", id: "gpt-5.5", name: "GPT-5.5" }],
  historyMessages: [
    {
      role: "user",
      content: [{ type: "text", text: "帮我找一下那份季度报告。" }],
      timestamp: now - 5000,
    },
    {
      role: "assistant",
      model: "gpt-5.5",
      provider: "openai",
      content: [{ type: "text", text: `找到了：[季度报告](${REPORT})，点开就能看。` }],
      stopReason: "stop",
      timestamp: now - 4000,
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
    "exec.approval.list": { approvals: [] },
    "plugin.approval.list": { approvals: [] },
  },
};

async function prepare({ page }) {
  await page.route("**/laolao-link-viewer.js*", (route) =>
    route.fulfill({ status: 200, contentType: "text/javascript", body: "" }),
  );
  // The linked page itself, served locally so the iframe has real content.
  await page.route(`${REPORT}*`, (route) =>
    route.fulfill({ status: 200, contentType: "text/html; charset=utf-8", body: REPORT_PAGE }),
  );
}

await captureShots({
  name: "k6-link-viewer",
  route: "chat",
  scenario,
  prepare,
  setup: async ({ page }) => {
    const link = page.locator(".chat-bubble a", { hasText: "季度报告" });
    await link.waitFor({ timeout: 30_000 });
    await page.waitForFunction(() => document.documentElement.hasAttribute("data-laolao-mode"));

    // Rail launcher: one button, a direct rail child, rendered by cle-core.
    const launcher = page.locator(".chat-workspace-rail > #laolao-browser-workspace-entry");
    await launcher.waitFor({ state: "attached", timeout: 30_000 });
    const rail = await page.evaluate(() => ({
      count: document.querySelectorAll("#laolao-browser-workspace-entry").length,
      globe: Boolean(
        document.querySelector('#laolao-browser-workspace-entry svg[data-pinkie-ic="globe"]'),
      ),
      legacyStyle: [...document.querySelectorAll("style")].some((s) =>
        (s.textContent || "").includes("#laolao-browser-workspace-entry{"),
      ),
      collapsed: Boolean(document.querySelector(".chat-workspace-rail--collapsed")),
    }));
    assert.equal(rail.count, 1, "exactly one launcher");
    assert.equal(rail.globe, true, "launcher uses the PinkieIcons globe");
    assert.equal(rail.legacyStyle, false, "legacy laolao-link-viewer.js must not be loaded");
    if (rail.collapsed) {
      await launcher.waitFor({ state: "visible" });
    }

    // Chat link -> native preview dialog -> the linked page inside its iframe.
    await link.click();
    const viewer = page.locator("#laolao-link-viewer.is-open");
    await viewer.waitFor({ timeout: 10_000 });
    assert.equal(await page.locator("#laolao-link-viewer").count(), 1);
    assert.equal(await viewer.locator(".laolao-link-viewer__url").textContent(), REPORT);
    const iframe = viewer.locator("iframe.laolao-link-viewer__iframe");
    await iframe.waitFor({ state: "visible", timeout: 10_000 });
    assert.equal(await iframe.getAttribute("src"), REPORT);
    await page
      .frameLocator("#laolao-link-viewer iframe.laolao-link-viewer__iframe")
      .locator("h1", { hasText: REPORT_TITLE })
      .waitFor({ timeout: 10_000 });
    await viewer.locator(".laolao-link-viewer__loading").waitFor({ state: "hidden" });
    assert.equal(await viewer.locator(".laolao-link-viewer__fallback").isVisible(), false);
  },
});
