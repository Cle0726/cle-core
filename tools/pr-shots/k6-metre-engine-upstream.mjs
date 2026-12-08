// K6 metre-engine-upstream (laolao-metre-engine-upstream.js): the row at the
// bottom of the Metre engine menu's model submenu, now appended by the native
// ui/src/lib/metre-engine-upstream/metre-engine-upstream-boot.ts listener.
//  - k6-metre-engine-upstream-switch: Claude Code can switch -> 「改用本机网关」.
//  - k6-metre-engine-upstream-off: Antigravity can't -> dimmed row + 「用不了：…」.
// Day / night, 1440. Run with:
//   node --import tsx tools/pr-shots/k6-metre-engine-upstream.mjs --out shots
//
// Blocked in Pinkie mode: laolao-metre-engine-upstream.js (the injection this
// PR migrates) is answered with an empty 200, so the row in the picture is
// drawn by the native listener. The engine menu itself is still painted by
// laolao-metre-engine.js (+ .css), which is NOT blocked. The script also
// asserts the bridge on window.Pinkie.metreEngineUpstream is the native
// accessor (the injection assigns a plain frozen object).
//
// In e2e mode (no Pinkie bundle, so no engine injection) a bare menu body is
// built in the page and the same pk-eng-upstream event dispatched, which
// checks the main.ts wiring end to end.
import assert from "node:assert/strict";
import { captureShots } from "./lib.mjs";

const BLOCKED = /\/laolao-metre-engine-upstream\.js(?:\?|$)/;
const now = Date.now();
const sessionKey = "agent:metre:shot";

const row = (id, driver, name, extra = {}) => ({
  id,
  driver,
  name,
  state: "ready",
  text: "",
  enabled: true,
  installed: true,
  signedIn: true,
  upstream: "own",
  quota: { state: "unknown" },
  models: [{ slug: `${id}/m1`, name: `${name} Model`, isDefault: true }],
  setup: { canInstall: false, canAuthenticate: false },
  guide: {
    install: "",
    login: "",
    loginHint: "",
    link: "",
    note: "",
    managedInstall: false,
    managedSignin: false,
  },
  ...extra,
});
const engines = [
  row("claudeAgent", "claudeAgent", "Claude Code", {
    switchable: { to: "claudeAgent-pinkie" },
    models: [
      { slug: "mm/aws-quick/claude-opus-4-6-20260514", name: "", isDefault: true },
      { slug: "mm/aws-quick/claude-sonnet-4-5-20250929", name: "" },
    ],
  }),
  row("claudeAgent-pinkie", "claudeAgent", "Claude Code · 本机网关", {
    upstream: "pinkie",
    switchable: { to: "claudeAgent-pinkie" },
    models: [{ slug: "pinkie/gw/top", name: "Top", isDefault: true }],
  }),
  row("antigravity", "antigravity", "Antigravity", {
    switchable: { why: "只能用 Google 账号或 Gemini 的 API 密钥，没有换上游的口子" },
  }),
];

const scenario = {
  sessionKey,
  models: [{ provider: "openai", id: "gpt-5.5", name: "GPT-5.5" }],
  historyMessages: [
    {
      role: "user",
      content: [{ type: "text", text: "这段对话换个引擎来做。" }],
      timestamp: now - 4000,
    },
  ],
  methodResponses: {
    "pinkie.session.lineage": { children: {}, states: {}, away: {} },
    "pinkie.session.title.metadata": { rows: {} },
    "pinkie.engines.session": {
      sessionKey,
      pref: { engine: "metre" },
      summary: null,
      error: "",
      service: { running: true },
    },
    "pinkie.engines.catalog": { enabled: true, running: true, source: "live", levels: [], engines },
    "pinkie.engines.players": { players: [] },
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
          label: "换引擎",
          displayName: "换引擎",
          model: "gpt-5.5",
          modelProvider: "openai",
          lastMessagePreview: "这段对话换个引擎来做。",
          updatedAt: now,
        },
      ],
    },
  },
};

const UPSTREAM = ".pk-eng-menu__item--upstream";

async function assertNativeBridge(page) {
  const kind = await page.evaluate(() => {
    const d = Object.getOwnPropertyDescriptor(window.Pinkie ?? {}, "metreEngineUpstream");
    return d ? (typeof d.get === "function" ? "native" : "legacy") : "missing";
  });
  assert.equal(kind, "native", "Pinkie.metreEngineUpstream must be the native bridge");
}

async function openModels(page, engineName) {
  // Registered in setup, i.e. after lib.mjs' own init script, so Metre wins over "project".
  await page.addInitScript(() => {
    localStorage.setItem("laolao:active-mode", "metre");
    localStorage.setItem("laolao.workspaceMode.v1", "metre");
  });
  await page.goto(
    page.url().replace(/\/chat.*$/, `/chat?session=${encodeURIComponent(sessionKey)}`),
  );
  await page.locator("#laolao-splash").waitFor({ state: "hidden", timeout: 30_000 });
  const chip = page.locator(".agent-chat__composer-controls > .pk-eng-chip");
  await chip.waitFor({ timeout: 30_000 });
  await chip.click();
  await page.locator(".pk-eng-menu__group").first().waitFor({ timeout: 30_000 });
  await page
    .locator(".pk-eng-menu__item")
    .filter({
      has: page.locator(".pk-eng-menu__name", { hasText: new RegExp(`^${engineName}$`) }),
    })
    .click();
  await page.locator(".pk-eng-menu__back").waitFor();
  await page.locator(UPSTREAM).waitFor({ timeout: 10_000 });
  assert.equal(await page.locator(UPSTREAM).count(), 1, "exactly one upstream row");
  await assertNativeBridge(page);
}

// e2e fallback: no engine injection, so dispatch the event on a bare menu body.
async function fakeMenu(page, engineId) {
  await page
    .locator(".agent-chat__composer-shell, .chat-main")
    .first()
    .waitFor({ timeout: 30_000 });
  await page.evaluate(
    ({ list, id }) => {
      const menu = document.createElement("div");
      menu.className = "pk-eng-menu";
      menu.setAttribute("role", "menu");
      menu.style.cssText =
        "position:fixed;left:40px;top:40px;width:300px;padding:6px;z-index:9999;" +
        "background:var(--card,#fff);border:1px solid var(--border,#ddd);border-radius:10px";
      menu.innerHTML = '<div class="pk-eng-menu__body" style="display:grid;gap:4px"></div>';
      document.body.append(menu);
      const body = menu.querySelector(".pk-eng-menu__body");
      const target = list.find((r) => r.id === id);
      body.dispatchEvent(
        new CustomEvent("pk-eng-upstream", {
          bubbles: true,
          detail: { row: target, rows: list, go: (to) => (document.body.dataset.shotWent = to) },
        }),
      );
    },
    { list: engines, id: engineId },
  );
  await page.locator(UPSTREAM).waitFor({ timeout: 10_000 });
  assert.equal(await page.locator(UPSTREAM).count(), 1, "exactly one upstream row");
  await assertNativeBridge(page);
}

async function block(page) {
  await page.route(BLOCKED, (route) =>
    route.fulfill({ status: 200, contentType: "text/javascript", body: "" }),
  );
}

for (const [name, engineName, engineId, check] of [
  [
    "k6-metre-engine-upstream-switch",
    "Claude Code",
    "claudeAgent",
    async (item) => {
      assert.equal(await item.locator(".pk-eng-menu__name").textContent(), "改用本机网关");
      assert.equal(await item.locator(".pk-eng-menu__note").count(), 0);
      assert.equal(await item.getAttribute("aria-disabled"), null);
    },
  ],
  [
    "k6-metre-engine-upstream-off",
    "Antigravity",
    "antigravity",
    async (item) => {
      assert.equal(await item.getAttribute("aria-disabled"), "true");
      assert.match(await item.getAttribute("class"), /pk-eng-menu__item--dim/);
      assert.equal(
        await item.locator(".pk-eng-menu__note").textContent(),
        "用不了：只能用 Google 账号或 Gemini 的 API 密钥，没有换上游的口子",
      );
    },
  ],
]) {
  await captureShots({
    name,
    route: "chat",
    scenario,
    widths: [1440],
    async prepare({ page, pinkie }) {
      if (pinkie) {
        await block(page);
      }
    },
    async setup({ page }) {
      const pinkie = (process.env.SHOTS_MODE || "pinkie") === "pinkie";
      if (pinkie) {
        await openModels(page, engineName);
      } else {
        await fakeMenu(page, engineId);
      }
      await check(page.locator(UPSTREAM));
    },
  });
}
