// Run with: node --import tsx tools/pr-shots/k6-link-viewer.mjs --out shots
// K6: laolao-link-viewer.js migrated into cle-core: preview dialog
// (ui/src/pages/chat/link-viewer-preview.ts), rail globe launcher
// (components/chat-session-workspace.ts) and the attachment-video action, all
// driven by link-viewer-controller.ts; styles in ui/src/styles/chat/link-viewer.css.
// Stubbed legacy file (200, empty body): laolao-link-viewer.js. The injection
// ships no .css of its own; its dialog rules sit in laolao-theme.css (identical
// to the migrated copy) and cannot be blanked without dropping the whole skin.
// Every shot asserts exactly one launcher, rendered by cle-core (no legacy
// <style> tag), and the native preview's fallback panel after the 5s timeout.
import assert from "node:assert/strict";
import { captureShots } from "./lib.mjs";

if ((process.env.SHOTS_MODE || "pinkie") !== "pinkie") {
  // The preview and launcher are Pinkie-only (html[data-laolao-mode]).
  throw new Error("k6-link-viewer.mjs needs SHOTS_MODE=pinkie");
}

const BLOCKED = "https://blocked.example/report";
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
      content: [{ type: "text", text: `找到了：[季度报告](${BLOCKED})，点开就能看。` }],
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
  // Never answer the target: no iframe load, so the native 5s fallback shows.
  await page.route(`${BLOCKED}*`, () => {});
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

    // Chat link -> native preview -> fallback panel after EMBED_TIMEOUT_MS.
    await link.click();
    const viewer = page.locator("#laolao-link-viewer.is-open");
    await viewer.waitFor({ timeout: 10_000 });
    assert.equal(await page.locator("#laolao-link-viewer").count(), 1);
    assert.equal(await viewer.locator(".laolao-link-viewer__url").textContent(), BLOCKED);
    const fallback = viewer.locator(".laolao-link-viewer__fallback");
    await fallback.waitFor({ state: "visible", timeout: 15_000 });
    assert.equal(
      await fallback.locator(".laolao-link-viewer__fallback-title").textContent(),
      "该网站拒绝了嵌入预览",
    );
    assert.equal(await fallback.locator(".laolao-link-viewer__fallback-url").inputValue(), BLOCKED);
  },
});
