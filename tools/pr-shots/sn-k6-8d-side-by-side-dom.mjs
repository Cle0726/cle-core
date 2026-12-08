// Scenario: K6-8d side-by-side native DOM render cutover.
//
// Covers the two blind spots a plain chat-basics capture would miss: the
// composer toggle + model-pair picker row (armed, before a comparison
// starts), and the rendered two-column comparison panel once both sides
// have finished and the user is choosing which answer to keep.
import { captureShots } from "./lib.mjs";

// Legacy injection blocked in pinkie mode (coordinator rule for K6 migrations):
// this PR migrates laolao-side-by-side.js + laolao-side-by-side.css, so both are
// answered with an empty 200 before navigation (captureShots `prepare`), making
// every pixel below come from the native ui/src side-by-side code. Blocked files:
//   - laolao-side-by-side.js
//   - laolao-side-by-side.css
const LEGACY_SBS = /\/laolao-side-by-side\.(js|css)(?:\?|$)/;
const legacyBlocks = new WeakMap();

async function stubLegacySideBySide({ page, pinkie }) {
  const blocked = [];
  legacyBlocks.set(page, { blocked, pinkie });
  await page.route(LEGACY_SBS, (route) => {
    const url = route.request().url();
    blocked.push(url);
    return route.fulfill({
      status: 200,
      contentType: url.includes(".css") ? "text/css" : "application/javascript",
      body: "",
    });
  });
}

async function verifyLegacyBlocked(page) {
  const state = legacyBlocks.get(page);
  if (!state) {
    throw new Error("stubLegacySideBySide did not run before navigation");
  }
  const { blocked, pinkie } = state;
  console.log("[sbs] blocked legacy injection", { pinkie, blocked });
  if (pinkie && !blocked.some((u) => /\.js(?:\?|$)/.test(u))) {
    throw new Error("pinkie mode: laolao-side-by-side.js was never requested, block not verified");
  }
  // Native side-by-side-controller installs Pinkie.sideBySideNative, and the
  // compat alias Pinkie.sideBySide only when no legacy laolao-side-by-side.js tag
  // is in the page (here the tag stays, answered empty, so sideBySide stays
  // absent). Only a sideBySide value that differs from the native bridge means
  // the legacy injection claimed the slot.
  const legacyPresent = await page.evaluate(() => {
    const p = window.Pinkie;
    if (!p || !Object.hasOwn(p, "sideBySide") || p.sideBySide == null) {
      return false;
    }
    return p.sideBySide !== p.sideBySideNative;
  });
  if (legacyPresent) {
    throw new Error("legacy laolao-side-by-side.js still claimed window.Pinkie.sideBySide");
  }
}

// CI diagnostics for #441: print the options actually rendered, whether the
// picker row is still attached, and which catalog RPCs the page issued.
async function dumpSbsOptions(page, gateway, tag) {
  console.log(
    `[sbs:${tag}] options`,
    await page
      .locator(".pinkie-sbs-pick__select option")
      .evaluateAll((os) => os.map((o) => o.value)),
  );
  console.log(`[sbs:${tag}] rows`, await page.locator(".pinkie-sbs-models").count());
  const methods = (await gateway.getRequests()).map((r) => r.method);
  console.log(
    `[sbs:${tag}] catalog rpc`,
    methods.filter((m) => /models|metadata|startup/.test(m)),
  );
}

const sessionKey = "agent:main:main";
const leftKey =
  "agent:main:internal-session-effects:pinkie-side-aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa-left";
const rightKey =
  "agent:main:internal-session-effects:pinkie-side-aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa-right";

const models = [
  { provider: "openai", id: "gpt-5.5", name: "GPT-5.5", available: true },
  { provider: "anthropic", id: "claude-opus-5.5", name: "Claude Opus 5.5", available: true },
];

const sideBySideView = {
  phase: "choosing",
  models: ["openai/gpt-5.5", "anthropic/claude-opus-5.5"],
  sides: {
    left: { key: leftKey, model: "openai/gpt-5.5", status: "final" },
    right: { key: rightKey, model: "anthropic/claude-opus-5.5", status: "final" },
  },
};

const baseScenario = {
  sessionKey,
  models,
  historyMessages: [
    {
      role: "user",
      content: "比较一下这两个模型的回答。",
      timestamp: Date.now() - 2000,
      __openclaw: { id: "user-1" },
    },
  ],
};

// 1. Composer armed: toggle on, model-pair picker row visible, before send.
await captureShots({
  name: "sn-k6-8d-side-by-side-armed",
  route: "chat",
  scenario: baseScenario,
  prepare: stubLegacySideBySide,
  async setup({ page, gateway }) {
    await verifyLegacyBlocked(page);
    await page.locator(".agent-chat__composer-combobox > textarea").waitFor();
    // The composer tray can collapse this toggle ~1s after mount (tray.ts
    // polls every 1000ms); a real click would then flake on CI timing the
    // same way the production tray-menu row does it: dispatch the click
    // event directly rather than waiting on CSS visibility.
    await page.locator(".pinkie-sbs-toggle").dispatchEvent("click");
    await page.locator(".pinkie-sbs-models").waitFor();
    // The picker row mounts immediately on arm, but its <option>s only
    // populate once chatModelCatalog resolves from the async chat.metadata
    // / models.list fetch (side-by-side-helpers.ts
    // sideBySideModelOptionsFromCatalog) — waiting on the container alone
    // races that fetch on a cold CI runner. Wait for the actual option
    // values before selecting.
    // <option> elements inside a <select> are never Playwright-"visible"
    // (only the <select> box paints) — wait for them to be attached to the
    // DOM instead, which is what actually signals the catalog has arrived.
    await dumpSbsOptions(page, gateway, "before-openai");
    await page
      .locator('.pinkie-sbs-pick__select option[value="openai/gpt-5.5"]')
      .first()
      .waitFor({ state: "attached" });
    await dumpSbsOptions(page, gateway, "before-anthropic");
    await page
      .locator('.pinkie-sbs-pick__select option[value="anthropic/claude-opus-5.5"]')
      .first()
      .waitFor({ state: "attached" });
    await page.locator(".pinkie-sbs-pick__select").nth(0).selectOption("openai/gpt-5.5");
    await page.locator(".pinkie-sbs-pick__select").nth(1).selectOption("anthropic/claude-opus-5.5");
  },
});

// 2. Comparison finished (choosing phase): two-column panel rendered below
// the thread with real side text fetched via chat.history per internal
// side session, and the adopt buttons enabled.
await captureShots({
  name: "sn-k6-8d-side-by-side-panel",
  route: "chat",
  scenario: {
    ...baseScenario,
    methodResponses: {
      "pinkie.chat.sideBySide": sideBySideView,
      "chat.history": {
        cases: [
          {
            match: { sessionKey: leftKey },
            response: {
              messages: [
                {
                  role: "assistant",
                  content: "这是左边模型的回答。",
                  timestamp: Date.now() - 1000,
                  __openclaw: { id: "left-1" },
                },
              ],
            },
          },
          {
            match: { sessionKey: rightKey },
            response: {
              messages: [
                {
                  role: "assistant",
                  content: "这是右边模型的回答。",
                  timestamp: Date.now() - 1000,
                  __openclaw: { id: "right-1" },
                },
              ],
            },
          },
          {
            match: { sessionKey },
            response: { messages: baseScenario.historyMessages },
          },
        ],
      },
    },
  },
  prepare: stubLegacySideBySide,
  async setup({ page, gateway }) {
    await verifyLegacyBlocked(page);
    await page.locator(".agent-chat__composer-combobox > textarea").waitFor();
    // The composer tray can collapse this toggle ~1s after mount (tray.ts
    // polls every 1000ms); a real click would then flake on CI timing the
    // same way the production tray-menu row does it: dispatch the click
    // event directly rather than waiting on CSS visibility.
    await page.locator(".pinkie-sbs-toggle").dispatchEvent("click");
    await page.locator(".pinkie-sbs-models").waitFor();
    // The picker row mounts immediately on arm, but its <option>s only
    // populate once chatModelCatalog resolves from the async chat.metadata
    // / models.list fetch (side-by-side-helpers.ts
    // sideBySideModelOptionsFromCatalog) — waiting on the container alone
    // races that fetch on a cold CI runner. Wait for the actual option
    // values before selecting.
    // <option> elements inside a <select> are never Playwright-"visible"
    // (only the <select> box paints) — wait for them to be attached to the
    // DOM instead, which is what actually signals the catalog has arrived.
    await dumpSbsOptions(page, gateway, "before-openai");
    await page
      .locator('.pinkie-sbs-pick__select option[value="openai/gpt-5.5"]')
      .first()
      .waitFor({ state: "attached" });
    await dumpSbsOptions(page, gateway, "before-anthropic");
    await page
      .locator('.pinkie-sbs-pick__select option[value="anthropic/claude-opus-5.5"]')
      .first()
      .waitFor({ state: "attached" });
    await page.locator(".pinkie-sbs-pick__select").nth(0).selectOption("openai/gpt-5.5");
    await page.locator(".pinkie-sbs-pick__select").nth(1).selectOption("anthropic/claude-opus-5.5");
    await page
      .locator(".agent-chat__composer-combobox > textarea")
      .fill("比较一下这两个模型的回答。");
    await page.locator(".agent-chat__input .chat-send-btn").click();
    await page.locator(".pinkie-sbs").waitFor();
    await page.getByText("这是左边模型的回答。", { exact: true }).waitFor({ timeout: 30_000 });
    await page.getByText("这是右边模型的回答。", { exact: true }).waitFor({ timeout: 30_000 });
  },
});
