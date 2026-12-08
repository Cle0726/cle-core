// K6: Metre「允许的命令」card in the Pinkie settings popover
// (ported from laolao-metre-allow.js, now installed from main.ts via metre-allow-boot.ts).
//
// Pinkie mode only: the card mounts into #laolao-user-settings (drawn by
// laolao-settings-user.js), which bare mode does not have, and only shows in Metre.
// The script boots straight into Metre, opens the settings popover from the
// sidebar footer, scrolls to the card and types a bare `*` + clicks once so the
// shot also shows the「确认放行全部」second-step state.
//
// Legacy injection blocked (17:32 rule): every request for
//   laolao-metre-allow.js
//   laolao-metre-allow.css
// is answered with an empty 200, so the card in the shot is drawn by the
// cle-core module. The script fails unless both files were requested and
// blocked, and unless Pinkie.metreAllow is present (only cle-core can have
// published it once the injection is blocked).
import { captureShots } from "./lib.mjs";

const now = Date.now();
const sessionKey = "agent:metre:dashboard:current";
const BLOCKED = ["laolao-metre-allow.js", "laolao-metre-allow.css"];
const BLOCKED_RE = /\/laolao-metre-allow\.(js|css)(?:\?|$)/;

const approvals = {
  version: 1,
  defaults: { security: "full", ask: "off" },
  agents: {
    metre: {
      security: "allowlist",
      ask: "on-miss",
      allowlist: [
        { id: "a1", pattern: "git" },
        { id: "a2", pattern: "pnpm" },
        {
          id: "a3",
          pattern: "/Users/pinkie/Projects/cle-core/node_modules/.bin/vitest",
          argPattern: "run --maxWorkers=1",
        },
      ],
    },
  },
};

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
    "exec.approvals.get": { file: approvals, hash: "mock-hash-1" },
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

await captureShots({
  name: "k6-metre-allow",
  route: "chat",
  scenario,
  widths: [1440],
  async setup({ page }) {
    const blocked = new Set();
    await page.route(BLOCKED_RE, (route) => {
      const file = new URL(route.request().url()).pathname.split("/").pop();
      blocked.add(file);
      return route.fulfill({
        status: 200,
        contentType: file.endsWith(".css") ? "text/css" : "text/javascript",
        body: "",
      });
    });
    // captureShots seeds project mode; this init script runs after it, so the
    // next load boots straight into Metre (the only mode the card shows in).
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

    const missing = BLOCKED.filter((file) => !blocked.has(file));
    if (missing.length) {
      throw new Error(`legacy injection not requested/blocked: ${missing.join(", ")}`);
    }
    const native = await page.evaluate(
      () => typeof globalThis.Pinkie?.metreAllow?.reload === "function",
    );
    if (!native) {
      throw new Error("Pinkie.metreAllow was not published by the cle-core module");
    }

    await page.locator('a.sidebar-footer-icon[aria-label="设置"]').click({ timeout: 30_000 });
    await page.locator("#laolao-user-settings:not([hidden])").waitFor({ timeout: 30_000 });
    const card = page.locator("#laolao-user-settings .pk-metre-allow:not([hidden])");
    await card.waitFor({ timeout: 30_000 });
    await card.locator(".pk-metre-allow__item").nth(2).waitFor({ timeout: 30_000 });
    await card.getByText("参数：run --maxWorkers=1").waitFor();

    await card.getByLabel("要允许的命令").fill("*");
    await card.getByRole("button", { name: "加进清单" }).click();
    await card.getByRole("button", { name: "确认放行全部" }).waitFor();
    await card.locator(".pk-metre-allow__status").filter({ hasText: "单独一个 *" }).waitFor();
    await card.scrollIntoViewIfNeeded();
    await page.waitForTimeout(300);
  },
});
