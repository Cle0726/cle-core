import assert from "node:assert/strict";
import { mkdir, readdir, readFile } from "node:fs/promises";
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
// Pre-bundle every lit entry the components import, so Vite does not discover a
// new one mid-load and reload the page under page.evaluate().
const litEntries = new Set(["lit"]);
for (const file of await readdir(resolve("apps/metre-web/src/components"), { recursive: true })) {
  if (!file.endsWith(".ts") || file.endsWith(".test.ts")) {
    continue;
  }
  const text = await readFile(resolve("apps/metre-web/src/components", file), "utf8");
  for (const match of text.matchAll(/from "(lit(?:\/[\w./-]+)?)"/g)) {
    litEntries.add(match[1]);
  }
}
const server = await createServer({
  root: resolve("apps/metre-web"),
  configFile: resolve("apps/metre-web/vite.config.ts"),
  server: { host: "127.0.0.1", port: 0, strictPort: false },
  optimizeDeps: { include: [...litEntries] },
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
      // Date.now() is pinned by page.clock, so the relative times are stable.
      const now = Date.now();
      const minute = 60_000;
      const session = (key, minutesAgo, extra = {}) => ({
        session: { key, label: labels[key], updatedAt: now - minutesAgo * minute, ...extra },
        children: [],
        depth: 0,
      });
      const roots = [
        session("agent:a:main", 3, { hasActiveRun: true, modelProvider: "external-engine" }),
        session("agent:b:main", 42),
        session("agent:c:main", 9 * 24 * 60),
        session("agent:d:main", 26 * 60),
        session("agent:e:main", 4 * 24 * 60),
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
        timezoneId: "Asia/Shanghai",
        reducedMotion: "reduce",
      });
      try {
        const page = await context.newPage();
        await page.clock.setFixedTime(new Date("2026-12-07T15:30:00+08:00"));
        await mount(page, base, width, theme);
        await page.mouse.move(width - 5, 895);
        await checkRows(page);
        await page.screenshot({
          path: resolve(out, `426-sidebar-${width}-${theme}.png`),
          animations: "disabled",
        });

        // Right-click the last session row through the real contextmenu path,
        // near its bottom edge, so the menu opens below the list instead of over
        // the titles. The right-clicked row keeps focus, so its own inline actions
        // stay visible next to the menu; no other row is affected.
        const rowMain = page.locator('metre-sidebar-panel .row-main[data-key="agent:e:main"]');
        const box = await rowMain.boundingBox();
        await rowMain.click({ button: "right", position: { x: 24, y: box.height - 3 } });
        const menu = page.locator("metre-sidebar-panel .context-menu");
        await menu.waitFor();
        await menu.locator(".context-menu-item").first().hover();
        assert.deepEqual(
          await menu
            .locator(".context-menu-item")
            .allTextContents()
            .then((items) => items.map((item) => item.trim())),
          ["置顶", "归档", "重命名", "删除"],
        );
        // The menu must not cover any other row's title.
        const menuBox = await menu.boundingBox();
        for (const name of await page.locator("metre-sidebar-panel .row-main .name").all()) {
          const nameBox = await name.boundingBox();
          const overlaps =
            nameBox.x < menuBox.x + menuBox.width &&
            menuBox.x < nameBox.x + nameBox.width &&
            nameBox.y < menuBox.y + menuBox.height &&
            menuBox.y < nameBox.y + nameBox.height;
          assert.equal(overlaps, false, `context menu covers ${await name.textContent()}`);
        }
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
