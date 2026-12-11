// #569: real Metre composer, fixture transport. These pictures demonstrate draft and Send
// behavior, not server persistence; a chat.send acknowledgement never changes the fixture row.
import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { resolve } from "node:path";
import { chromium } from "playwright";
import { createServer } from "vite";

const outIndex = process.argv.indexOf("--out");
const out = resolve(outIndex < 0 ? "pr-shots" : process.argv[outIndex + 1]);
const key = "agent:metre:session-think-demo";
const height = 900;

async function mount(page, origin, theme) {
  await page.goto(origin + "/metre/?scenario=mw-engine-menu-esc&theme=" + theme);
  await page.waitForFunction(() => window.Pinkie?.metreWeb?.ready);
  await page.evaluate(async ({ key, theme }) => {
    const app = document.querySelector("metre-app");
    if (!app?.scenarioSnapshot) throw new Error("Safe scenario did not mount");
    const { ComposerLiveWiring } = await import("/metre/src/controllers/composer-live-wiring.ts");
    const { bindLiveShellActions } = await import("/metre/src/main.ts");
    const { MetreTempoChangeEvent } = await import("/metre/src/components/composer/metre-tempo-chip.ts");
    const url = new URL(location.href);
    url.searchParams.delete("scenario");
    history.replaceState(null, "", url);
    app.scenarioSnapshot = null;
    const row = {
      key, label: "排练笔记", thinkingDefault: "high",
      thinkingLevels: [{ id: "off", label: "Off" }, { id: "low", label: "Low" }],
      ...(theme === "night" ? { thinkingLevel: "off" } : {}),
    };
    const calls = [];
    window.sessionThinkEvidence = calls;
    const rpc = {
      async request(method, params) {
        calls.push({ method, params });
        if (method === "commands.list") return { commands: [{ name: "think" }] };
        if (method === "chat.send") return { ok: true };
        throw new Error("Unexpected fixture RPC: " + method);
      },
    };
    const paint = () => {
      app.model = {
        sessions: [row], selectedKey: key, connection: "connected",
        theme: theme === "night" ? "dark" : "light", composerLive: wiring.getState(),
      };
    };
    let nextId = 0;
    const wiring = new ComposerLiveWiring({
      rpc, storage: window.localStorage, refreshSessions: paint, onChange: paint,
      initialSendKey: "modifier-enter", createId: () => "session-think-submit-" + ++nextId,
    });
    wiring.bind(app);
    bindLiveShellActions(app, {
      rpc, composerWiring: wiring, refreshSessions: paint,
      getSelectedKey: () => key, setSelectedKey: () => { throw new Error("Unexpected session switch"); },
      themeTarget: document.documentElement, themeStorage: window.localStorage,
      isThemeCurrentlyDark: () => theme === "night",
    });
    wiring.syncSessionState({ sessionKey: key, streaming: false, locked: false, connected: true });
    // Commit a real browser-only preference through the normal chip event. The command
    // should not carry it, but an ordinary message afterwards still needs it.
    app.dispatchEvent(new MetreTempoChangeEvent("high"));
    if (wiring.getState().tempoTier !== "high") throw new Error("Local high was not applied");
    await wiring.refreshSlashCommands();
    paint();
    await app.updateComplete;
  }, { key, theme });
  await page.locator("metre-live-layout metre-composer-bar").waitFor();
  assert.equal(await page.locator("html").getAttribute("data-theme"), theme === "day" ? "light" : "dark");
}

async function capture(page, origin, width, theme) {
  await mount(page, origin, theme);
  const input = page.getByRole("textbox", { name: "消息输入框", exact: true });
  const picker = page.getByRole("combobox", { name: "会话思考档位", exact: true });
  const send = page.getByRole("button", { name: "发送", exact: true });
  const calls = () => page.evaluate(() => window.sessionThinkEvidence);
  const initial = [{ method: "commands.list", params: { scope: "text" } }];
  const label = theme === "day" ? "会话：默认（高）" : "会话：关闭";
  const shot = async (stage) => {
    await page.mouse.move(0, 0);
    await page.screenshot({ path: resolve(out, "569-session-think-" + stage + "-" + width + "-" + theme + ".png"), animations: "disabled" });
  };

  await input.fill("/think ");
  await picker.waitFor();
  assert.deepEqual(await picker.locator("option").evaluateAll(items => items.map(x => x.value)), ["", "default", "off", "low"]);
  assert.equal(await picker.locator("option:checked").textContent(), label);
  assert.deepEqual(await calls(), initial);
  await picker.click({ trial: true });
  const bounds = await picker.boundingBox();
  assert.ok(bounds && bounds.width > 0 && bounds.height > 0 && bounds.x >= 0 && bounds.y >= 0 &&
    bounds.x + bounds.width <= width && bounds.y + bounds.height <= height, "Picker must fit on screen");
  await shot("options");
  await picker.selectOption("low");
  await picker.waitFor({ state: "detached" });
  assert.equal(await input.inputValue(), "/think low");
  assert.deepEqual(await calls(), initial, "Staging must not send or change a remote preference");
  await send.click({ trial: true });
  await shot("draft");
  // The normal Send control, not the picker, is what issues the command.
  await send.click();
  await page.waitForFunction(() => window.sessionThinkEvidence.length > 1);
  const expected = [...initial, { method: "chat.send", params: {
    sessionKey: key, message: "/think low", idempotencyKey: "session-think-submit-1",
  } }];
  assert.deepEqual(await calls(), expected);
  // The fixture never reported a new saved value. A generic send ACK must not invent one.
  await input.fill("/think ");
  await picker.waitFor();
  assert.equal(await picker.locator("option:checked").textContent(), label);
  assert.deepEqual(await calls(), expected);

  await input.fill("普通消息夹具");
  await send.click();
  await page.waitForFunction(() => window.sessionThinkEvidence.length === 3);
  const actual = await calls();
  const ordinaryId = actual[2]?.params?.idempotencyKey;
  assert.match(ordinaryId, /^session-think-submit-[1-9]\d*$/);
  assert.notEqual(ordinaryId, expected[1].params.idempotencyKey);
  assert.deepEqual(actual, [...expected, { method: "chat.send", params: {
    sessionKey: key, message: "普通消息夹具", idempotencyKey: ordinaryId, thinking: "high",
  } }]);
}

await mkdir(out, { recursive: true });
const server = await createServer({
  root: resolve("apps/metre-web"), configFile: resolve("apps/metre-web/vite.config.ts"),
  server: { host: "127.0.0.1", port: 0, strictPort: false },
});
let browser;
try {
  await server.listen();
  const address = server.httpServer.address();
  if (!address || typeof address === "string") throw new Error("No fixture server address");
  const origin = "http://127.0.0.1:" + address.port;
  browser = await chromium.launch();
  for (const width of [1440, 820]) {
    for (const theme of ["day", "night"]) {
      const page = await browser.newPage({
        viewport: { width, height }, locale: "zh-CN",
        colorScheme: theme === "night" ? "dark" : "light", reducedMotion: "reduce",
      });
      try {
        await page.route("**/*", route => new URL(route.request().url()).origin === origin
          ? route.continue() : route.abort("blockedbyclient"));
        await capture(page, origin, width, theme);
      } finally {
        await page.close();
      }
    }
  }
} finally {
  await browser?.close();
  await server.close();
}
