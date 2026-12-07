import { mkdir } from "node:fs/promises";
import { resolve } from "node:path";
import { chromium } from "playwright";
import { createServer } from "vite";

// K8-3 W12 widgets: topbar notification entry -> notification center panel,
// and the first-entry onboarding card on the home stage. Side-ask card,
// version switcher and the metre-memory-editor component were all deleted in
// 40b37d04 (no backend RPC backs any of them) -- nothing left to screenshot
// for those three.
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
    title: "等待你的批准",
    summary: "一个工具调用需要确认后才能继续。",
    createdAt: Date.now() - 60_000,
    read: false,
    count: 1,
  },
  {
    id: "n2",
    kind: "task_complete",
    threadId: "t2",
    title: "任务已完成",
    summary: "后台任务已经跑完，点击查看结果。",
    createdAt: Date.now() - 300_000,
    read: true,
    count: 1,
  },
  {
    id: "n3",
    kind: "disconnect_anomaly",
    threadId: "t3",
    title: "连接中断",
    summary: "网关连接短暂断开后已自动重连。",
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
    const page = await browser.newPage({
      viewport: { width: 1440, height: 900 },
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
    await page.locator(".notifications-button").click();
    await page.locator("metre-notification-center").waitFor();
    await page.screenshot({
      path: resolve(out, `438-notification-center-${theme}.png`),
      animations: "disabled",
    });
    await page.close();
  }

  for (const theme of ["light", "dark"]) {
    const page = await browser.newPage({
      viewport: { width: 1440, height: 900 },
      colorScheme: theme,
      locale: "zh-CN",
      reducedMotion: "reduce",
    });
    await gotoLiveModel(
      page,
      baseUrl,
      {
        sessions: [],
        connection: "connected",
        selectedKey: null,
        locked: false,
        onboardingVisible: true,
      },
      theme,
    );
    await page.locator(`html[data-theme="${theme}"]`).waitFor();
    await page.locator("metre-onboarding-card").waitFor();
    await page.screenshot({
      path: resolve(out, `438-onboarding-card-${theme}.png`),
      animations: "disabled",
    });
    await page.close();
  }
} finally {
  await browser?.close();
  await server.close();
}
