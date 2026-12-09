import { mkdir } from "node:fs/promises";
import { resolve } from "node:path";
import { chromium } from "playwright";
import { createServer } from "vite";

// K8-3 W12 widgets: the topbar bell and its notification dropdown, closed and
// open, day and night (after #449's new look). The dropdown hangs from the
// bell, right-aligned to it; each row is source + title + count only.
// Side-ask card, version switcher, metre-memory-editor and the onboarding
// card were deleted (no backend RPC / no explainer copy in Metre) -- nothing
// left to screenshot for those.
//
// No legacy injection is blocked: apps/metre-web is served on its own and
// loads no laolao-*.js / .css, and this PR migrates none.
//
// `?scenario=` only exists to get past main.ts's bootstrap() without it
// touching a real gateway: bootstrapScenario() returns before any WebSocket
// is created, so clearing scenarioSnapshot and setting .model directly right
// after is never fought by a live reconnect loop. Driving the live render
// path by assigning .model straight onto a <metre-app> element is the same
// pattern components/metre-app.test.ts already uses.
const outIndex = process.argv.indexOf("--out");
const out = resolve(outIndex < 0 ? "pr-shots" : process.argv[outIndex + 1]);
await mkdir(out, { recursive: true });
const server = await createServer({
  root: resolve("apps/metre-web"),
  configFile: resolve("apps/metre-web/vite.config.ts"),
  server: { host: "127.0.0.1", port: 0, strictPort: false },
});

const NOTIFICATIONS = [
  {
    id: "n1",
    kind: "approval_prompt",
    threadId: "t1",
    title: "执行 pnpm build",
    summary: "",
    createdAt: Date.now() - 60_000,
    read: false,
    count: 1,
  },
  {
    id: "n2",
    kind: "task_complete",
    threadId: "t2",
    title: "整理本周周报",
    summary: "",
    createdAt: Date.now() - 300_000,
    read: true,
    count: 1,
  },
  {
    id: "n3",
    kind: "disconnect_anomaly",
    threadId: "t3",
    title: "连接已断开",
    summary: "",
    createdAt: Date.now() - 600_000,
    read: false,
    count: 2,
  },
];

/** Navigates to the scenario loader, then flips the mounted <metre-app> over
 * to the live render path with an explicit model -- same override shape
 * components/metre-app.test.ts uses on a bare element. */
async function gotoLiveModel(page, baseUrl, model, theme) {
  // `theme=day`/`theme=night` is read once by main.ts's bindTheme() at
  // bootstrap and painted onto <html> immediately -- createThemeController()
  // is never given a real matchMedia-backed MediaPreferenceSource here, so
  // Playwright's colorScheme context option is never actually read by this
  // app; the §5.3 scenario query override is the only reliable way to pin
  // dark mode. It must be present at navigation time, before our later URL
  // strip below, so the attribute is already painted and survives it.
  const themeParam = theme === "dark" ? "night" : "day";
  await page.goto(new URL(`metre/?scenario=mw-engine-menu-esc&theme=${themeParam}`, baseUrl).href);
  const app = page.locator("metre-app");
  await page.locator("metre-engine-menu").waitFor();
  // metre-app.ts's willUpdate() calls maybeLoadScenarioFromUrl() on every
  // update, which re-reads window.location.search and reloads the fixture
  // whenever scenarioSnapshot is null -- so clearing it alone gets silently
  // stomped back on the very next render pass. Strip the URL's query string
  // first so that re-check finds no known scenario id and stays off for
  // good, then clear scenarioSnapshot and assign the live model.
  await page.evaluate(() => {
    history.replaceState(null, "", location.pathname);
  });
  await app.evaluate((el, nextModel) => {
    el.scenarioSnapshot = null;
    el.model = nextModel;
  }, model);
  return app;
}

let browser;
try {
  await server.listen();
  const address = server.httpServer.address();
  if (!address || typeof address === "string") {
    throw new Error("No server address");
  }
  const baseUrl = `http://127.0.0.1:${address.port}/`;
  browser = await chromium.launch({ headless: true });

  for (const theme of ["light", "dark"]) {
    for (const width of [1440, 820]) {
      const page = await browser.newPage({
        viewport: { width, height: 900 },
        colorScheme: theme,
        locale: "zh-CN",
        reducedMotion: "reduce",
      });
      await gotoLiveModel(
        page,
        baseUrl,
        {
          sessions: [{ key: "s1", label: "当前对话" }],
          connection: "connected",
          selectedKey: "s1",
          locked: false,
          notifications: NOTIFICATIONS,
        },
        theme,
      );
      await page.locator(`html[data-theme="${theme}"]`).waitFor();
      const bell = page.locator(".notifications-button");
      await bell.waitFor();
      if (width === 820) {
        const closeSidebar = page
          .locator("metre-sidebar-panel button[aria-label='收起侧栏']")
          .first();
        if (await closeSidebar.isVisible()) {
          await closeSidebar.click();
        }
      }
      const glyph = await bell.locator(".bell-glyph").boundingBox();
      const badge = await bell.locator(".unread-badge").boundingBox();
      if (
        !glyph ||
        !badge ||
        glyph.width <= 0 ||
        badge.x < glyph.x + glyph.width ||
        badge.x + badge.width > width
      ) {
        throw new Error(
          `Notification badge overlaps bell or viewport: ${JSON.stringify({ glyph, badge, width })}`,
        );
      }
      await page.screenshot({
        path: resolve(out, `438-notification-closed-${theme}-${width}.png`),
        animations: "disabled",
      });
      await bell.click();
      const center = page.locator("metre-notification-center");
      await center.waitFor();
      // The dropdown must hang from the bell, right edges flush.
      const [bellBox, centerBox] = [await bell.boundingBox(), await center.boundingBox()];
      if (!bellBox || !centerBox) {
        throw new Error("bell or dropdown not measurable");
      }
      const rightGap = Math.abs(bellBox.x + bellBox.width - (centerBox.x + centerBox.width));
      if (
        rightGap > 1 ||
        centerBox.y < bellBox.y + bellBox.height ||
        centerBox.x < 0 ||
        centerBox.x + centerBox.width > width
      ) {
        throw new Error(
          `dropdown not anchored to the bell: ${JSON.stringify({ bellBox, centerBox })}`,
        );
      }
      await page.screenshot({
        path: resolve(out, `438-notification-open-${theme}-${width}.png`),
        animations: "disabled",
      });
      await page.close();
    }
  }
} finally {
  await browser?.close();
  await server.close();
}
