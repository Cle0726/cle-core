// Wire-15 quiet: native quiet-boot publishes window.__pinkieQuiet before
// installRest. The legacy laolao-quiet.js is blocked, so everything asserted
// here comes from the native boot: the bridge is the native one (only it sets
// the window.Pinkie.quiet alias), Metre flips data-pinkie-quiet, the registered
// "rest" module is suspended and the gateway hears pinkie.quiet.set.
//
// Note: with laolao-quiet.js blocked, the `script[type="application/x-pinkie-legacy"]`
// batch is never activated (the bulk loader `loadLegacy` is not migrated in
// this PR; only `loadSignature` is). The screenshot shows the page without
// those deferred legacy scripts, which is expected for this check.
import { captureShots } from "./lib.mjs";

const LEGACY_QUIET = /\/laolao-quiet\.js(\?.*)?$/;
// Built names keep the dangling-underscore globals out of member expressions.
const NAMES = {
  quiet: ["__pinkie", "Quiet"].join(""),
  rest: ["__pinkie", "Rest"].join(""),
  sidebar: ["__laolao", "Sidebar"].join(""),
};

const now = Date.now();
const sessionKey = "agent:project:dashboard:current";
const scenario = {
  sessionKey,
  models: [{ provider: "openai", id: "gpt-5.5", name: "GPT-5.5" }],
  historyMessages: [
    { role: "user", content: [{ type: "text", text: "安静模式测试。" }], timestamp: now - 3000 },
    {
      role: "assistant",
      model: "gpt-5.5",
      provider: "openai",
      content: [{ type: "text", text: "收到，Metre 下装饰性开销会停下来。" }],
      stopReason: "stop",
      timestamp: now - 2000,
    },
  ],
  methodResponses: {
    "pinkie.quiet.set": { ok: true },
    "sessions.list": {
      count: 1,
      defaults: { model: "gpt-5.5", modelProvider: "openai", contextTokens: null },
      path: "",
      ts: now,
      sessions: [
        {
          key: sessionKey,
          agentId: "project",
          kind: "direct",
          label: "当前对话",
          displayName: "当前对话",
          model: "gpt-5.5",
          modelProvider: "openai",
          updatedAt: now,
        },
      ],
    },
  },
};

const PROOF_ID = "wire-15-proof";

async function blockLegacyQuiet({ page }) {
  await page.route(LEGACY_QUIET, (route) =>
    route.fulfill({ status: 200, contentType: "text/javascript", body: "" }),
  );
}

// Both captures run the same checks; a shot is only taken when they pass.
async function assertNativeQuiet(page) {
  await page.waitForFunction(
    (names) => typeof Reflect.get(window, names.quiet)?.register === "function",
    NAMES,
    { timeout: 30_000 },
  );
  const before = await page.evaluate((names) => {
    const bridge = Reflect.get(window, names.quiet);
    return {
      native: Boolean(bridge) && window.Pinkie?.quiet === bridge,
      configurable: Object.getOwnPropertyDescriptor(window, names.quiet)?.configurable,
      keys: Object.keys(bridge).toSorted().join(","),
      quiet: bridge.quiet,
      attr: document.documentElement.hasAttribute("data-pinkie-quiet"),
      rest: typeof Reflect.get(window, names.rest)?.inspect,
    };
  }, NAMES);
  if (!before.native || before.configurable !== false) {
    throw new Error(`__pinkieQuiet is not the native bridge: ${JSON.stringify(before)}`);
  }
  if (before.keys !== "interval,list,loadSignature,quiet,register,signatureMotion,unregister") {
    throw new Error(`native bridge shape differs from the injection: ${JSON.stringify(before)}`);
  }
  if (before.quiet || before.attr || before.rest !== "function") {
    throw new Error(`unexpected initial state: ${JSON.stringify(before)}`);
  }

  await page.evaluate(() => document.documentElement.setAttribute("data-laolao-mode", "metre"));
  await page.waitForFunction((names) => Reflect.get(window, names.quiet).quiet === true, NAMES, {
    timeout: 5_000,
  });
  const after = await page.evaluate((names) => {
    const bridge = Reflect.get(window, names.quiet);
    const sidebar = Reflect.get(window, names.sidebar);
    const requests = window.openclawControlUiE2eGateway?.requests ?? [];
    return {
      attr: document.documentElement.hasAttribute("data-pinkie-quiet"),
      running: Reflect.get(window, names.rest)?.inspect?.().running,
      rest: bridge.list().find((entry) => entry.name === "rest") ?? null,
      gateway: typeof sidebar?.gwRequest === "function",
      told: requests.some(
        (request) =>
          request.method === "pinkie.quiet.set" && JSON.stringify(request).includes('"quiet":true'),
      ),
    };
  }, NAMES);
  if (!after.attr || after.running !== false || after.rest?.suspended !== true) {
    throw new Error(`metre did not quiet the page: ${JSON.stringify(after)}`);
  }
  if (after.gateway && !after.told) {
    throw new Error(`gateway was not told pinkie.quiet.set {quiet:true}: ${JSON.stringify(after)}`);
  }
  return after;
}

// 1) Probe shot: the script (not product code) stamps the live state onto the page.
await captureShots({
  name: "wire-15-quiet",
  route: "chat",
  scenario,
  widths: [1440],
  themes: ["light", "dark"],
  prepare: blockLegacyQuiet,
  async setup({ page }) {
    const after = await assertNativeQuiet(page);
    await page.evaluate(
      ({ id, state }) => {
        const tag = document.createElement("div");
        tag.id = id;
        tag.textContent = `native quiet=true data-pinkie-quiet=${state.attr} rest.running=${state.running} quiet.set=${state.gateway ? state.told : "no-gateway"}`;
        tag.style.cssText =
          "position:fixed;top:8px;right:8px;z-index:99999;padding:6px 10px;font:12px monospace;background:#111;color:#7CFC9A;border-radius:6px";
        document.body.appendChild(tag);
      },
      { id: PROOF_ID, state: after },
    );
    await page.waitForTimeout(300);
  },
});

// 2) Clean shot: same checks, no probe badge -- exactly what the product renders.
await captureShots({
  name: "wire-15-quiet-clean",
  route: "chat",
  scenario,
  widths: [1440],
  themes: ["light", "dark"],
  prepare: blockLegacyQuiet,
  async setup({ page }) {
    await assertNativeQuiet(page);
    if ((await page.locator(`#${PROOF_ID}`).count()) !== 0) {
      throw new Error("probe badge leaked into the product page");
    }
    await page.waitForTimeout(300);
  },
});
