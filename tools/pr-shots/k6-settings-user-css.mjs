// K6 17b: settings-user stylesheet now native (ui/src/styles/settings-user.css).
//
// Only the legacy STYLESHEET is blocked: every request for
//   laolao-settings-user.css
// is answered with an empty 200, so any style on the settings popover comes from
// cle-core's styles.css. The legacy .js still draws the popover DOM (that wiring is
// 17a, not this change). Metre mode, 1440 and 820 (820 opens the collapsed nav
// first), day / night. The script fails unless, once the popover is open, the css
// was requested and blocked, the popover's computed style proves the native rules
// applied (position: fixed on #laolao-user-settings, overflow auto on the scroll
// area), and every [hidden] node inside it computes to display: none (the native
// file carries that override through [hidden][hidden] selector weight).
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
    const settings = page.locator('a.sidebar-footer-icon[aria-label="设置"]');
    if ((page.viewportSize()?.width ?? 1440) < 1000) {
      // 820: the nav is an off-canvas drawer (translateX(-100%)). Playwright's
      // isVisible() stays true while it is off screen, so decide by viewport
      // and, after opening it with the topbar menu button
      // (app-topbar.ts .topbar-nav-toggle), wait until the footer settings
      // icon's rect is inside the viewport (drawer slid in), as #534 does.
      const drawerToggle = page.locator("button.topbar-nav-toggle");
      await drawerToggle.waitFor({ state: "visible", timeout: 30_000 });
      await drawerToggle.click({ timeout: 30_000 });
      await page
        .locator('button.topbar-nav-toggle[aria-expanded="true"]')
        .waitFor({ state: "attached", timeout: 10_000 })
        .catch(() => {
          throw new Error("820: nav drawer did not open (topbar-nav-toggle aria-expanded != true)");
        });
      await page
        .waitForFunction(
          (selector) => {
            const node = document.querySelector(selector);
            if (!node) {
              return false;
            }
            const rect = node.getBoundingClientRect();
            return rect.width > 0 && rect.left >= 0 && rect.right <= window.innerWidth;
          },
          'a.sidebar-footer-icon[aria-label="设置"]',
          { timeout: 10_000 },
        )
        .catch(async () => {
          const box = await settings.boundingBox();
          throw new Error(
            `820: drawer open but settings icon not inside the viewport: ${JSON.stringify(box)}`,
          );
        });
    }
    await settings.click({ timeout: 30_000 });
    const panel = page.locator("#laolao-user-settings:not([hidden])");
    await panel.waitFor({ timeout: 30_000 });
    // Checked only once the popover is open: the legacy <link> may load lazily.
    if (blockedCss < 1) {
      throw new Error("legacy laolao-settings-user.css was not requested/blocked");
    }
    const styles = await page.evaluate(() => {
      const root = document.querySelector("#laolao-user-settings");
      const scroll = root?.querySelector(".pinkie-user-settings__scroll");
      const hidden = root
        ? [...root.querySelectorAll("[hidden]")].filter(
            (node) => getComputedStyle(node).display !== "none",
          )
        : [];
      return {
        position: root ? getComputedStyle(root).position : null,
        overflowY: scroll ? getComputedStyle(scroll).overflowY : null,
        hiddenCount: root ? root.querySelectorAll("[hidden]").length : 0,
        hiddenShown: hidden.map((node) => node.className || node.tagName),
      };
    });
    if (styles.position !== "fixed" || styles.overflowY !== "auto") {
      throw new Error(`native settings-user css not applied: ${JSON.stringify(styles)}`);
    }
    if (styles.hiddenShown.length) {
      throw new Error(`[hidden] nodes still displayed: ${styles.hiddenShown.join(", ")}`);
    }
    console.log(`[k6-settings-user-css] [hidden] nodes in popover: ${styles.hiddenCount}`);
    await page.waitForTimeout(300);
  },
});
