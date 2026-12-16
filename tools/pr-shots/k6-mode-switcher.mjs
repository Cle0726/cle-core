// K6 PR screenshots: native mode switcher (window.Pinkie.modeSwitcher).
// Blocks the legacy laolao-mode-switcher.js injection so only the native
// switcher renders, then opens the menu so reviewers can inspect all 6 modes.
import assert from "node:assert/strict";
import { captureShots } from "./lib.mjs";

if ((process.env.SHOTS_MODE || "pinkie") !== "pinkie") {
  console.log("[k6-mode-switcher] Skipping: requires SHOTS_MODE=pinkie");
  process.exit(0);
}

const SESSION_KEY = "agent:project:ms-shot";
const USER_TEXT = "帮我把本周发布清单和接口变更整理成一页摘要。";
const ASSISTANT_TEXT =
  "已整理 3 项核心接口改动与回滚检查点，你可以在左侧按需要切换到项目、想法或 Metre 工作区继续跟进。";
const NOW = Date.parse("2026-12-07T09:00:00.000Z");

const SWITCHER = ".laolao-mode-switcher";
const SIDEBAR_TOGGLE =
  '.topbar-nav-toggle, button[aria-label="展开侧边栏"], [data-pinkie-sidebar-toggle]';

const scenario = {
  sessionKey: SESSION_KEY,
  assistantName: "Pinkie",
  models: [{ provider: "openai", id: "gpt-5.5", name: "GPT-5.5" }],
  historyMessages: [
    {
      role: "user",
      content: [{ type: "text", text: USER_TEXT }],
      timestamp: NOW,
    },
    {
      role: "assistant",
      model: "gpt-5.5",
      provider: "openai",
      content: [{ type: "text", text: ASSISTANT_TEXT }],
      timestamp: NOW + 4_000,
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
          key: SESSION_KEY,
          agentId: "project",
          kind: "direct",
          label: "本周发布清单",
          displayName: "本周发布清单",
          model: "gpt-5.5",
          modelProvider: "openai",
          updatedAt: NOW,
          lastMessagePreview: "已整理 3 项核心接口改动与回滚检查点",
        },
      ],
    },
  },
};

let legacyBlocked = 0;
// An empty response alone leaves the <script> tag in the DOM; the native boot yields
// while that tag is present (legacy still ships it), so drop the tag from the document.
const LEGACY_TAG = /<script\b[^>]*\/laolao-mode-switcher\.js[^>]*>\s*<\/script>[^\S\n]*\n?/g;
let strippedTags = 0;

await captureShots({
  name: "k6-mode-switcher",
  route: "chat",
  scenario,
  widths: [1440, 820],
  async prepare({ page }) {
    await page.route(/\/laolao-mode-switcher\.js(?:\?|$)/, (route) => {
      legacyBlocked += 1;
      return route.fulfill({
        status: 200,
        contentType: "application/javascript",
        body: "",
      });
    });
    // Registered last, so Playwright consults it first; non-documents fall back.
    await page.route("**/*", async (route) => {
      if (route.request().resourceType() !== "document") {
        await route.fallback();
        return;
      }
      const response = await route.fetch();
      const body = (await response.text()).replace(LEGACY_TAG, () => {
        strippedTags += 1;
        return "";
      });
      await route.fulfill({ response, body });
    });
  },
  async setup({ page }) {
    await page.getByText(ASSISTANT_TEXT).first().waitFor({ state: "visible", timeout: 30_000 });
    await page
      .locator("#laolao-splash")
      .waitFor({ state: "hidden", timeout: 15_000 })
      .catch(() => {});

    assert.ok(
      strippedTags + legacyBlocked >= 1,
      `[k6-mode-switcher] legacy laolao-mode-switcher.js was not intercepted (stripped=${strippedTags}, blocked=${legacyBlocked})`,
    );
    const legacyTags = await page.evaluate(
      () => document.querySelectorAll('script[src*="/laolao-mode-switcher.js"]').length,
    );
    assert.equal(legacyTags, 0, "[k6-mode-switcher] legacy <script> tag was not stripped");

    const api = await page.evaluate(() => {
      const ms = window.Pinkie?.modeSwitcher;
      return {
        exists: Boolean(ms),
        frozen: ms ? Object.isFrozen(ms) : false,
        activeMode: typeof ms?.activeMode,
        switchMode: typeof ms?.switchMode,
        render: typeof ms?.render,
        closeMenu: typeof ms?.closeMenu,
        dataMode: document.documentElement.getAttribute("data-laolao-mode"),
      };
    });
    assert.ok(api.exists, "[k6-mode-switcher] window.Pinkie.modeSwitcher is missing");
    assert.equal(api.frozen, true, "[k6-mode-switcher] window.Pinkie.modeSwitcher is not frozen");
    for (const fn of ["activeMode", "switchMode", "render", "closeMenu"]) {
      assert.equal(
        api[fn],
        "function",
        `[k6-mode-switcher] modeSwitcher.${fn} is ${api[fn]}, expected function`,
      );
    }
    assert.equal(
      api.dataMode,
      "project",
      `[k6-mode-switcher] data-laolao-mode is ${JSON.stringify(api.dataMode)}, expected "project"`,
    );

    // At 820px the sidebar starts collapsed (off-canvas); expand it first.
    const switcherInViewport = (selector) => {
      const el = document.querySelector(selector);
      if (!el) {
        return false;
      }
      const rect = el.getBoundingClientRect();
      return rect.left >= 0 && rect.width > 0 && rect.height > 0;
    };
    const inViewport = await page.evaluate(switcherInViewport, SWITCHER);
    if (!inViewport) {
      await page.locator(SIDEBAR_TOGGLE).first().click();
      await page.waitForFunction(switcherInViewport, SWITCHER, { timeout: 15_000 });
    }

    await page.locator(SWITCHER).first().click();
    await page.locator(".laolao-mode-menu").first().waitFor({ state: "visible", timeout: 15_000 });

    const optionCount = await page.locator(".laolao-mode-menu__option").count();
    assert.equal(optionCount, 6, `[k6-mode-switcher] expected 6 mode options, got ${optionCount}`);
    // Menu intentionally left open for the screenshot.
  },
});
