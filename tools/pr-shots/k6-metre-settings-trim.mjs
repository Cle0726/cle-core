// Run with: node --import tsx tools/pr-shots/k6-metre-settings-trim.mjs --out shots
// Metre settings: the「聊天里用 ! 直接跑命令」card (ui/src/pages/chat/composer-bang-boot.ts)
// drops its standing explanation and keeps only the title + switch (Metre allows
// no explanatory copy).
//
// Pinkie mode only: the card mounts into #laolao-user-settings (drawn by the
// Pinkie settings injection). The script boots straight into Metre, as
// k6-metre-allow.mjs, opens the settings popover from the sidebar gear and
// scrolls to the card.
//
// Stubbed legacy files (200, empty body), as k6-composer-bang.mjs, so the card
// in the shot is drawn by cle-core:
//   - laolao-composer-bang.js
//   - laolao-composer-bang.css
import assert from "node:assert/strict";
import { captureShots } from "./lib.mjs";

if ((process.env.SHOTS_MODE || "pinkie") !== "pinkie") {
  throw new Error("k6-metre-settings-trim.mjs needs SHOTS_MODE=pinkie");
}

const now = Date.now();
const sessionKey = "agent:metre:dashboard:current";
const scenario = {
  assistantName: "Pinkie",
  sessionKey,
  models: [{ provider: "openai", id: "gpt-5.5", name: "GPT-5.5" }],
  historyMessages: [
    {
      role: "user",
      content: [{ type: "text", text: "跑一下单测。" }],
      timestamp: now - 130_000,
    },
    {
      role: "assistant",
      model: "gpt-5.5",
      provider: "openai",
      content: [{ type: "text", text: "单测全过了。" }],
      stopReason: "stop",
      timestamp: now - 120_000,
    },
  ],
  methodResponses: {
    "skills.status": {
      workspaceDir: "/mock/workspace",
      managedSkillsDir: "/mock/skills",
      skills: [],
    },
    // The mode switcher derives Metre from agent:metre:* keys, and metre-lock
    // would send a locked Metre back to chat.
    "pinkie.guard.metreStatus": { locked: false, required: false, unlocked: true },
    "pinkie.session.lineage": { children: {}, states: {}, away: {} },
    "pinkie.session.title.metadata": { rows: {} },
    "exec.approval.list": { approvals: [] },
    "plugin.approval.list": { approvals: [] },
    "pinkie.shell.config.get": { enabled: true },
    "sessions.list": {
      count: 1,
      defaults: { model: "gpt-5.5", modelProvider: "openai", contextTokens: null },
      path: "",
      ts: now,
      sessions: [
        {
          key: sessionKey,
          agentId: "metre",
          kind: "direct",
          label: "单测",
          displayName: "单测",
          model: "gpt-5.5",
          modelProvider: "openai",
          lastMessagePreview: "单测全过了。",
          updatedAt: now,
        },
      ],
    },
  },
};

async function stubLegacyInjection({ page }) {
  await page.route("**/laolao-composer-bang.js*", (route) =>
    route.fulfill({ status: 200, contentType: "text/javascript", body: "" }),
  );
  await page.route("**/laolao-composer-bang.css*", (route) =>
    route.fulfill({ status: 200, contentType: "text/css", body: "" }),
  );
}

await captureShots({
  name: "k6-metre-settings-trim",
  route: "chat",
  scenario,
  // The sidebar (and its gear) collapses at 820, so 1440 only, as k6-composer-bang.mjs.
  widths: [1440],
  prepare: stubLegacyInjection,
  setup: async ({ page }) => {
    // captureShots seeds project mode; this init script runs after it, so the
    // next load boots straight into Metre (as k6-metre-allow.mjs).
    await page.addInitScript(() => {
      localStorage.setItem("laolao:active-mode", "metre");
      localStorage.setItem("laolao.workspaceMode.v1", "metre");
      const markMetre = () => document.documentElement?.setAttribute("data-laolao-mode", "metre");
      markMetre();
      document.addEventListener("readystatechange", () => {
        if (document.readyState === "interactive") {
          markMetre();
        }
      });
    });
    await page.goto(new URL(`chat?session=${encodeURIComponent(sessionKey)}`, page.url()).href);
    await page.locator('html[data-laolao-mode="metre"]').waitFor({ state: "attached" });
    await page.getByText("单测全过了。", { exact: true }).first().waitFor({ timeout: 30_000 });

    await page.locator('a.sidebar-footer-icon[aria-label="设置"]').click({ timeout: 30_000 });
    await page.locator("#laolao-user-settings:not([hidden])").waitFor({ timeout: 30_000 });
    const card = page.locator("#laolao-user-settings .pk-shell-card");
    await card.waitFor({ timeout: 30_000 });
    const native = await page.evaluate(
      () => typeof Object.getOwnPropertyDescriptor(window.Pinkie, "composerBang")?.get,
    );
    assert.equal(native, "function", "native composer-bang bridge should own Pinkie.composerBang");
    assert.equal(await page.locator("#laolao-user-settings .pk-shell-card").count(), 1);
    assert.equal(
      await card.locator(".pinkie-user-settings__card-title").textContent(),
      "聊天里用 ! 直接跑命令",
    );
    await card.locator('[role="switch"][aria-checked="true"]').waitFor();
    // Title + switch only: no standing explanation under the card.
    assert.equal(await card.locator(".pinkie-user-settings__hint").count(), 0);
    assert.ok(!(await card.textContent()).includes("模型看不到"), "explanation must be gone");
    await card.scrollIntoViewIfNeeded();
  },
});
