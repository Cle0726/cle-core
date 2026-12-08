import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { resolve } from "node:path";
import { chromium } from "playwright";
import { createServer } from "vite";

// Deterministic fixture only -- no gateway, no accounts, no credentials.
// <metre-sidebar-panel> never mounts on the ?scenario= fixture path, and the
// page's own <metre-app> would try a live gateway connection. So this script
// serves the real metre-web index.html (same-origin module resolution),
// removes that mount, and assembles the same product components metre-app's
// renderLive() uses -- <metre-live-layout> with <metre-topbar>,
// <metre-sidebar-panel>, <metre-home-stage> (the no-session-selected stage)
// and <metre-composer-bar> -- fed with fixed data. No wrapper markup or styling.
const outIndex = process.argv.indexOf("--out");
const out = resolve(outIndex < 0 ? "pr-shots" : process.argv[outIndex + 1]);
await mkdir(out, { recursive: true });
const server = await createServer({
  root: resolve("apps/metre-web"),
  configFile: resolve("apps/metre-web/vite.config.ts"),
  server: { host: "127.0.0.1", port: 0, strictPort: false },
});

const LABELS = {
  "agent:a:main": "重构鉴权模块",
  "agent:b:main": "迁移支付回调",
  "agent:c:main": "旧版接口清理",
  "agent:d:main": "整理发布说明",
  "agent:e:main": "周报草稿",
};

async function mount(page, base, width, theme) {
  await page.goto(base);
  await page.evaluate((themeValue) => {
    document.documentElement.setAttribute("data-theme", themeValue);
    document.querySelector("metre-app")?.remove();
  }, theme);
  await page.addScriptTag({
    type: "module",
    content: [
      "shell/metre-live-layout.ts",
      "shell/metre-home-stage.ts",
      "topbar/metre-topbar.ts",
      "sidebar/metre-sidebar-panel.ts",
      "composer/metre-composer-bar.ts",
    ]
      .map((file) => `import "/metre/src/components/${file}";`)
      .join("\n"),
  });
  await page.waitForFunction(() =>
    [
      "metre-live-layout",
      "metre-home-stage",
      "metre-topbar",
      "metre-sidebar-panel",
      "metre-composer-bar",
    ].every((tag) => customElements.get(tag)),
  );
  await page.evaluate(
    ({ labels, overlay, themeValue }) => {
      const now = 1_000_000;
      const session = (key, offset, extra = {}) => ({
        session: { key, label: labels[key], updatedAt: now - offset, ...extra },
        children: [],
        depth: 0,
      });
      const roots = [
        session("agent:a:main", 0, { hasActiveRun: true, modelProvider: "external-engine" }),
        session("agent:b:main", 10),
        session("agent:c:main", 20),
        session("agent:d:main", 30),
        session("agent:e:main", 40),
      ];
      document.documentElement.style.height = "100%";
      document.body.style.cssText = "margin:0;height:100%";

      const layout = document.createElement("metre-live-layout");
      layout.splitMode = overlay ? "overlay" : "dock";
      layout.sidebarOpen = true;
      layout.style.height = "100vh";

      const topbar = document.createElement("metre-topbar");
      topbar.slot = "topbar";
      topbar.theme = themeValue;
      topbar.sidebarExpanded = true;

      const panel = document.createElement("metre-sidebar-panel");
      panel.slot = "sidebar";
      panel.roots = roots;
      panel.metaByKey = new Map([
        ["agent:a:main", { pinned: true }],
        ["agent:c:main", { archived: true }],
      ]);
      panel.selectedKey = null;
      panel.filter = "all";
      panel.lastErrorByKey = new Map([["agent:b:main", "重命名失败，请重试"]]);

      const stage = document.createElement("div");
      stage.slot = "stage";
      const home = document.createElement("metre-home-stage");
      // Same static copy metre-app's HOME_STAGE_DEFAULT_MODEL passes today.
      home.model = { catStatus: "idle", guideText: "选择左侧的会话开始阅读，或等待新会话出现。" };
      stage.append(home);

      const composer = document.createElement("div");
      composer.slot = "composer";
      composer.append(document.createElement("metre-composer-bar"));

      layout.append(topbar, panel, stage, composer);
      document.body.append(layout);
      window.pkSidebarPanel = panel;
    },
    { labels: LABELS, overlay: width < 920, themeValue: theme },
  );
  await page.locator("metre-sidebar-panel .panel").waitFor();
  await page.locator("metre-home-stage").waitFor({ state: "attached" });
  await page.evaluate(() => document.fonts.ready);
}

async function checkRows(page) {
  const rows = await page.evaluate(() =>
    Array.from(window.pkSidebarPanel.shadowRoot.querySelectorAll(".row-main")).map((button) => {
      const name = button.querySelector(".name");
      const actions = button.parentElement.querySelector(".row-actions");
      return {
        key: button.dataset.key,
        text: name.textContent.trim(),
        clipped: name.scrollWidth > name.clientWidth,
        actionsShown: getComputedStyle(actions).display !== "none",
      };
    }),
  );
  // agent:c is archived, so its group starts collapsed.
  assert.deepEqual(
    rows.map((row) => row.key),
    ["agent:a:main", "agent:b:main", "agent:d:main", "agent:e:main"],
  );
  for (const row of rows) {
    assert.equal(row.text, LABELS[row.key]);
    assert.equal(row.clipped, false, `${row.key} title is clipped`);
    assert.equal(row.actionsShown, false, `${row.key} actions shown without hover`);
  }
}

let browser;
try {
  await server.listen();
  const address = server.httpServer.address();
  if (!address || typeof address === "string") {
    throw new Error("No server address");
  }
  const base = `http://127.0.0.1:${address.port}/metre/`;
  browser = await chromium.launch({ headless: true });

  for (const width of [1440, 820]) {
    for (const theme of ["light", "dark"]) {
      const context = await browser.newContext({
        viewport: { width, height: 900 },
        colorScheme: theme,
        locale: "zh-CN",
        reducedMotion: "reduce",
      });
      try {
        const page = await context.newPage();
        await mount(page, base, width, theme);
        await page.mouse.move(width - 5, 895);
        await checkRows(page);
        await page.screenshot({
          path: resolve(out, `426-sidebar-${width}-${theme}.png`),
          animations: "disabled",
        });

        // Right-click a row: the real contextmenu path, with the pointer over the
        // row so its hover actions show next to the menu.
        await page
          .locator('metre-sidebar-panel .row-main[data-key="agent:b:main"]')
          .click({ button: "right" });
        await page.locator("metre-sidebar-panel .context-menu").waitFor();
        assert.equal(
          await page
            .locator(
              'metre-sidebar-panel .row:has(.row-main[data-key="agent:b:main"]) .row-actions',
            )
            .isVisible(),
          true,
        );
        await page.screenshot({
          path: resolve(out, `426-sidebar-context-menu-${width}-${theme}.png`),
          animations: "disabled",
        });
      } finally {
        await context.close();
      }
    }
  }
} finally {
  await browser?.close();
  await server.close();
}
