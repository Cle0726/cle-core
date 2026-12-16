// Browser-local #569 evidence only: no authenticated gateway, no persisted
// server setting, and no implication that a provider offers every local tier.
import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { resolve } from "node:path";
import { chromium } from "playwright";
import { createServer } from "vite";

const arg = process.argv.indexOf("--out");
const out = resolve(arg < 0 ? "pr-shots" : process.argv[arg + 1]);
const height = 900;
const sessionA = "agent:metre:fixture-tempo-a";
const sessionB = "agent:metre:fixture-tempo-b";
const localLabel = "思考档位（仅此浏览器）";
await mkdir(out, { recursive: true });
const server = await createServer({
  root: resolve("apps/metre-web"),
  configFile: resolve("apps/metre-web/vite.config.ts"),
  server: { host: "127.0.0.1", port: 0, strictPort: false },
});

async function mountFixture(page, url, theme) {
  // Reopening this scenario URL makes a new app/controller in the same
  // browser context, preserving actual localStorage without touching a gateway.
  await page.goto(url);
  await page.waitForFunction(() => window.Pinkie?.metreWeb?.ready);
  await page.evaluate(async ({ sessionA, sessionB, theme }) => {
    const { ComposerLiveWiring } =
      await import("/metre/src/controllers/composer-live-wiring.ts");
    const { bindLiveShellActions } = await import("/metre/src/main.ts");
    const app = document.querySelector("metre-app");
    if (!app?.scenarioSnapshot) {
      throw new Error("Safe scenario did not mount");
    }
    const model = {
      sessions: [
        { key: sessionA, label: "旅行安排" },
        { key: sessionB, label: "读书笔记" },
      ],
      connection: "connected",
      theme: theme === "night" ? "dark" : "light",
    };
    // Leave the scenario's safe startup path, render the actual live shell.
    const liveUrl = new URL(location.href);
    liveUrl.searchParams.delete("scenario");
    history.replaceState(null, "", liveUrl);
    app.scenarioSnapshot = null;
    let selectedKey = sessionA;
    const calls = [];
    window.tempoFixtureCalls = calls;
    const rpc = {
      request: async (method, params) => {
        calls.push({ method, params });
        if (method !== "chat.send") {
          throw new Error("Unexpected fixture RPC: " + method);
        }
        // Record and acknowledge only. No server-owned state or model reply.
        return { ok: true };
      },
    };
    const sync = () => wiring.syncSessionState({
      sessionKey: selectedKey, connected: true, locked: false, streaming: false,
    });
    const paint = () => {
      app.model = { ...model, selectedKey, composerLive: wiring.getState() };
    };
    const select = (key) => {
      selectedKey = key;
      sync();
      paint();
    };
    const wiring = new ComposerLiveWiring({
      storage: window.localStorage,
      rpc,
      refreshSessions: sync,
      onChange: paint,
    });
    wiring.bind(app);
    bindLiveShellActions(app, {
      composerWiring: wiring,
      rpc,
      getSelectedKey: () => selectedKey,
      setSelectedKey: select,
      refreshSessions: sync,
      themeStorage: window.localStorage,
      themeTarget: document.documentElement,
      isThemeCurrentlyDark: () => theme === "night",
    });
    app.addEventListener("metre-session-jump", (event) => select(event.detail.key));
    select(sessionA);
    await app.updateComplete;
  }, { sessionA, sessionB, theme });
  await page.locator("metre-live-layout metre-composer-bar").waitFor();
  assert.equal(await page.locator("html").getAttribute("data-theme"), theme === "night" ? "dark" : "light");
}

async function capture(page, url, width, theme) {
  const trigger = page.locator("metre-live-layout metre-tempo-chip button.trigger");
  const slider = page.locator("metre-live-layout metre-tempo-chip [role=slider]");
  const calls = () => page.evaluate(() => window.tempoFixtureCalls);
  const expectLabel = async (label) => {
    await trigger.filter({ hasText: label }).waitFor();
    assert.equal((await trigger.textContent()).trim(), label);
  };
  const openMenu = async () => {
    await trigger.click();
    await slider.waitFor();
    assert.equal(await slider.getAttribute("aria-label"), localLabel);
    assert.equal(await slider.getAttribute("title"), localLabel);
  };
  const choose = async (steps, pending, committed) => {
    await openMenu();
    await slider.press("Home");
    for (let step = 0; step < steps; step++) {
      await slider.press("ArrowRight");
    }
    assert.equal(await slider.getAttribute("aria-valuetext"), pending);
    await slider.press("Enter");
    await slider.waitFor({ state: "detached" });
    await expectLabel(committed);
  };
  async function select(key) {
    const row = page.locator("metre-sidebar-panel .row-main[data-key=" + JSON.stringify(key) + "]");
    await row.click();
    await row.and(page.locator('[aria-selected="true"]')).waitFor();
  }
  const expected = [];
  async function send(key, message, thinking) {
    await page.getByRole("textbox", { name: "消息输入框", exact: true }).fill(message);
    await page.getByRole("button", { name: "发送", exact: true }).click();
    expected.push({
      method: "chat.send", sessionKey: key, message,
      hasThinking: thinking !== undefined, thinking,
    });
    await page.waitForFunction((count) => window.tempoFixtureCalls.length >= count, expected.length);
    assert.deepEqual(
      (await calls()).map(({ method, params }) => ({
        method,
        sessionKey: params?.sessionKey,
        message: params?.message,
        hasThinking: Object.hasOwn(params ?? {}, "thinking"),
        thinking: params?.thinking,
      })),
      expected,
    );
  }

  await mountFixture(page, url, theme);
  await expectLabel("默认");
  await choose(5, "Andante · 高思考", "Andante · 高");
  await openMenu();
  await slider.press("Home"); // uncommitted; selecting B must discard it
  await select(sessionB);
  await slider.waitFor({ state: "detached" });
  await expectLabel("默认");
  await choose(1, "Andante · 关闭思考", "关闭");
  await select(sessionA);
  await expectLabel("Andante · 高");
  assert.deepEqual(await calls(), [], "Local selection must not call sessions.patch or any RPC");

  await mountFixture(page, url, theme);
  await expectLabel("Andante · 高");
  await send(sessionA, "本地高档夹具", "high");
  await select(sessionB);
  await expectLabel("关闭");
  await send(sessionB, "本地关闭夹具", "off");
  await choose(0, "沿用默认档位", "默认");
  await send(sessionB, "沿用默认夹具", undefined);
  await select(sessionA);
  await expectLabel("Andante · 高");
  assert.equal((await calls()).length, expected.length, "Session navigation must not issue any RPC");
  await trigger.click({ trial: true });
  const box = await trigger.boundingBox();
  assert.ok(
    box && box.width > 0 && box.height > 0 && box.x >= 0 && box.y >= 0 &&
    box.x + box.width <= width && box.y + box.height <= height,
    "Local tempo trigger must remain inside the viewport",
  );
  await page.mouse.move(0, 0);
  await page.screenshot({
    path: resolve(out, "569-local-tempo-" + width + "-" + theme + ".png"),
    animations: "disabled",
  });
}

let browser;
try {
  await server.listen();
  const address = server.httpServer.address();
  if (!address || typeof address === "string") {
    throw new Error("No fixture server address");
  }
  const origin = "http://127.0.0.1:" + address.port;
  browser = await chromium.launch();
  for (const width of [1440, 820]) {
    for (const theme of ["day", "night"]) {
      const page = await browser.newPage({
        viewport: { width, height },
        locale: "zh-CN",
        colorScheme: theme === "night" ? "dark" : "light",
        reducedMotion: "reduce",
      });
      try {
        await page.route("**/*", (route) =>
          new URL(route.request().url()).origin === origin
            ? route.continue()
            : route.abort("blockedbyclient"),
        );
        await capture(page, origin + "/metre/?scenario=mw-engine-menu-esc&theme=" + theme, width, theme);
      } finally {
        await page.close();
      }
    }
  }
} finally {
  await browser?.close();
  await server.close();
}
