// K6 PR screenshots: native mode switcher (window.Pinkie.modeSwitcher).
// Blocks the legacy laolao-mode-switcher.js injection so only the native
// switcher renders, then opens the menu so reviewers can inspect all 6 modes.
import { captureShots } from "./lib/capture.mjs";

if ((process.env.SHOTS_MODE || "pinkie") !== "pinkie") {
  console.log("[k6-mode-switcher] Skipping: requires SHOTS_MODE=pinkie");
  process.exit(0);
}

const SESSION_KEY = "agent:project:ms-shot";
const USER_TEXT = "模式切换器现在是原生的吗？";
const ASSISTANT_TEXT =
  "原生模式切换器已接入，支持在唠嗑、项目、想法、学习、无限制与 Metre 模式间无缝切换。";
const NOW = Date.parse("2026-12-07T09:00:00.000Z");

const scenario = {
  sessionKey: SESSION_KEY,
  assistantName: "Pinkie",
  messages: [
    {
      role: "user",
      content: [{ type: "text", text: USER_TEXT }],
      timestamp: NOW,
    },
    {
      role: "assistant",
      content: [{ type: "text", text: ASSISTANT_TEXT }],
      timestamp: NOW + 4_000,
    },
  ],
  rpc: {
    "sessions.list": {
      ts: NOW + 4_000,
      path: "",
      count: 1,
      defaults: { model: null, contextTokens: null },
      sessions: [
        {
          key: SESSION_KEY,
          kind: "direct",
          label: "模式切换器",
          updatedAt: NOW + 4_000,
          lastMessagePreview: ASSISTANT_TEXT,
        },
      ],
    },
    "skills.status": { workspaceDir: "", managedSkillsDir: "", skills: [] },
    "pinkie.session.lineage": { sessionKey: SESSION_KEY, parent: null, children: [] },
    "pinkie.session.title.metadata": {
      sessionKey: SESSION_KEY,
      title: "模式切换器",
      source: "auto",
      updatedAt: NOW + 4_000,
    },
  },
};

await captureShots({
  name: "k6-mode-switcher",
  route: "chat",
  scenario,
  widths: [1440, 820],
  async setup({ page }) {
    await page.route(/\/laolao-mode-switcher\.js(?:\?|$)/, (route) =>
      route.fulfill({
        status: 200,
        contentType: "application/javascript",
        body: "",
      }),
    );
    await page.reload();

    await page.getByText(ASSISTANT_TEXT).first().waitFor({ state: "visible", timeout: 15_000 });
    await page
      .locator("#laolao-splash")
      .waitFor({ state: "hidden", timeout: 15_000 })
      .catch(() => {});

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
    if (!api.exists) {
      throw new Error("[k6-mode-switcher] window.Pinkie.modeSwitcher is missing");
    }
    if (api.frozen !== true) {
      throw new Error("[k6-mode-switcher] window.Pinkie.modeSwitcher is not frozen");
    }
    for (const fn of ["activeMode", "switchMode", "render", "closeMenu"]) {
      if (api[fn] !== "function") {
        throw new Error(`[k6-mode-switcher] modeSwitcher.${fn} is ${api[fn]}, expected function`);
      }
    }
    if (api.dataMode !== "project") {
      throw new Error(
        `[k6-mode-switcher] data-laolao-mode is ${JSON.stringify(api.dataMode)}, expected "project"`,
      );
    }

    const trigger = page.locator(".laolao-mode-switcher").first();
    await trigger.waitFor({ state: "visible", timeout: 15_000 });

    await trigger.click();
    await page.locator(".laolao-mode-menu").first().waitFor({ state: "visible", timeout: 15_000 });

    const optionCount = await page.evaluate(
      () => document.querySelectorAll(".laolao-mode-menu__option").length,
    );
    if (optionCount !== 6) {
      throw new Error(`[k6-mode-switcher] expected 6 mode options, got ${optionCount}`);
    }
    // Menu intentionally left open for the screenshot.
  },
});
