// K6 PR screenshots: `laolao-metre-workspace` in Pinkie mode.
//
// Captures the native Metre workspace port (`metre-workspace-boot.ts` +
// `styles/metre-workspace.css`) with the app forced into Metre mode, at
// 1440 and 820 widths, in both day and night themes. The session filter menu
// is opened before capture so the running / waiting / done rows are visible.
//
// Isolation (K6 rule): the legacy injection files are blocked so ONLY the
// native code renders:
//   - laolao-metre-workspace.js
//   - laolao-metre-workspace.css
// Both are answered with a 200 empty body via `page.route`, then the page is
// reloaded so nothing from the legacy bundle survives the first load.

import { captureShots } from "./lib.mjs";

const BLOCKED = /\/laolao-metre-workspace\.(?:js|css)(?:\?|$)/;

const NOW = Date.UTC(2026, 11, 7, 10, 0, 0);
const USER_TEXT = "Summarise today's metre runs.";
const ASSISTANT_TEXT = "Three metre sessions today: one running, one waiting, one done.";

const metreSession = (suffix, label, status, minutesAgo, extra = {}) => ({
  key: `agent:metre:ws:${suffix}`,
  agentId: "metre",
  label,
  displayName: label,
  status,
  hasActiveRun: false,
  updatedAt: NOW - minutesAgo * 60_000,
  model: "gpt-5.5",
  modelProvider: "openai",
  ...extra,
});

const scenario = {
  sessionKey: "agent:metre:ws:current",
  assistantName: "Pinkie",
  models: [{ provider: "openai", id: "gpt-5.5", name: "GPT-5.5" }],
  historyMessages: [
    {
      role: "user",
      content: [{ type: "text", text: USER_TEXT }],
      timestamp: NOW - 2 * 60_000,
    },
    {
      role: "assistant",
      content: [{ type: "text", text: ASSISTANT_TEXT }],
      model: "gpt-5.5",
      provider: "openai",
      timestamp: NOW - 60_000,
    },
  ],
  methodResponses: {
    "skills.status": {
      workspaceDir: "/mock/workspace",
      managedSkillsDir: "/mock/skills",
      skills: [],
    },
    "pinkie.guard.metreStatus": { locked: false, required: false, unlocked: true },
    "pinkie.session.lineage": { children: {}, states: {}, away: {} },
    "pinkie.session.title.metadata": { rows: {} },
    "sessions.list": {
      count: 3,
      sessions: [
        metreSession("current", "Metre · nightly ingest", "running", 1, {
          hasActiveRun: true,
        }),
        metreSession("review", "Metre · review queue", "waiting", 18),
        metreSession("report", "Metre · weekly report", "done", 95),
      ],
    },
  },
};

await captureShots({
  name: "k6-metre-workspace",
  route: "chat",
  scenario,
  widths: [1440, 820],
  async setup({ page, width }) {
    await page.route(BLOCKED, (route) => {
      const isCss = /\.css(?:\?|$)/.test(route.request().url());
      return route.fulfill({
        status: 200,
        contentType: isCss ? "text/css" : "text/javascript",
        body: "",
      });
    });

    await page.addInitScript(() => {
      try {
        localStorage.setItem("laolao:active-mode", "metre");
        localStorage.setItem("laolao.workspaceMode.v1", "metre");
      } catch {
        // Storage is unavailable on opaque origins (e.g. about:blank).
      }
      const applyMode = () => {
        document.documentElement?.setAttribute("data-laolao-mode", "metre");
      };
      applyMode();
      document.addEventListener("readystatechange", () => {
        if (document.readyState === "interactive") {
          applyMode();
        }
      });
    });

    await page.reload();

    await page
      .locator('html[data-laolao-mode="metre"]')
      .waitFor({ state: "attached", timeout: 30_000 });
    await page.getByText(ASSISTANT_TEXT).first().waitFor({ state: "visible", timeout: 30_000 });

    await page.waitForFunction(
      () => typeof window.Pinkie?.metreWorkspace?.ensure === "function",
      undefined,
      { timeout: 30_000 },
    );
    await page.evaluate(() => window.Pinkie.metreWorkspace.ensure());

    const filter = page.locator(".pk-metre-nav--filter").first();

    if ((await page.locator("#laolao-splash").count()) > 0) {
      await page.locator("#laolao-splash").waitFor({ state: "hidden", timeout: 30_000 });
    }

    if (width < 900) {
      if (!(await filter.isVisible())) {
        const toggle = page
          .locator(
            'button[aria-label*="侧边栏"]:visible, button[aria-label*="侧栏"]:visible, .nav-toggle:visible, .pk-sb-toggle:visible, header button:has(svg):visible',
          )
          .first();
        if ((await toggle.count()) > 0) {
          await toggle.click();
          await filter.waitFor({ state: "visible", timeout: 15_000 });
        }
      }
      await filter.waitFor({ state: "attached", timeout: 30_000 });
    }

    await filter.waitFor({ state: "visible", timeout: 30_000 });
    await filter.click();
    await page.locator(".pk-mw-filter-menu").first().waitFor({ state: "visible", timeout: 15_000 });
    await page
      .locator('.pk-mw-filter-menu [role="menuitemradio"], .pk-mw-filter-menu__item')
      .first()
      .waitFor({ state: "visible", timeout: 15_000 });
    await page.waitForTimeout(200);
  },
});
