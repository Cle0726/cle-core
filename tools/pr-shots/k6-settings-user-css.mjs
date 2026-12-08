// K6 17b: settings-user stylesheet now native (ui/src/styles/settings-user.css).
//
// Only the legacy STYLESHEET is blocked: every request for
//   laolao-settings-user.css
// is answered with an empty 200, so any style on the settings popover comes from
// cle-core's styles.css. The legacy .js still draws the popover DOM (that wiring is
// 17a, not this change). The script fails unless the css was requested and blocked,
// and unless the popover's computed style proves the native rules applied
// (position: fixed on #laolao-user-settings, overflow auto on the scroll area).
import { captureShots } from "./lib.mjs";

const now = Date.now();
const sessionKey = "agent:metre:dashboard:current";
const BLOCKED_RE = /\/laolao-settings-user\.css(?:\?|$)/;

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
  name: "k6-settings-user-css",
  route: "chat",
  scenario,
  widths: [1440],
  async setup({ page }) {
    let blockedCss = 0;
    await page.route(BLOCKED_RE, (route) => {
      blockedCss += 1;
      return route.fulfill({ status: 200, contentType: "text/css", body: "" });
    });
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
    if (blockedCss < 1) {
      throw new Error("legacy laolao-settings-user.css was not requested/blocked");
    }
    await page.locator('a.sidebar-footer-icon[aria-label="设置"]').click({ timeout: 30_000 });
    const panel = page.locator("#laolao-user-settings:not([hidden])");
    await panel.waitFor({ timeout: 30_000 });
    const styles = await page.evaluate(() => {
      const root = document.querySelector("#laolao-user-settings");
      const scroll = root?.querySelector(".pinkie-user-settings__scroll");
      return {
        position: root ? getComputedStyle(root).position : null,
        overflowY: scroll ? getComputedStyle(scroll).overflowY : null,
      };
    });
    if (styles.position !== "fixed" || styles.overflowY !== "auto") {
      throw new Error(`native settings-user css not applied: ${JSON.stringify(styles)}`);
    }
    await page.waitForTimeout(300);
  },
});
