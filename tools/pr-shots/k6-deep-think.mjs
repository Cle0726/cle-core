// K6 deep-think (laolao-deep-think.js): the composer 「极致思考」 button, its
// four-tier menu opened, and a tier fixed, day / night. Run with:
//   node --import tsx tools/pr-shots/k6-deep-think.mjs --out shots
//
// Blocked in Pinkie mode: laolao-deep-think.js (the injection this PR
// migrates) is answered with an empty 200 before navigation (prepare), so the
// shots show only what the native boot draws — with the legacy button present
// the native one stands down. Every Pinkie shot asserts the legacy script was
// actually requested and intercepted.
//
// laolao-web-gpt-collab.js is removed too: the native boot yields the whole
// feature while it is in the page (win-coord #805, until #631), and the head
// fragment carries its <script> tag. The tag is stripped from the document
// HTML (asserted per Pinkie shot) and the script itself answered with an empty
// 200 in case anything still requests it. Every other request falls back to
// the mock gateway's routes untouched.
import assert from "node:assert/strict";
import { captureShots } from "./lib.mjs";

const BLOCKED = /\/laolao-deep-think\.js(?:\?|$)/;
const WEB_GPT = /\/laolao-web-gpt-collab\.js(?:\?|$)/;
const WEB_GPT_TAG = /<script\b[^>]*\blaolao-web-gpt-collab\.js[^>]*>\s*<\/script>\s*/gi;
const BTN = ".agent-chat__composer-actions .pinkie-deep-think__btn";
const MENU = "#pinkie-deep-think-menu";
// The assistant line avoids 「我」: Pinkie's persona filter rewrites it to 「碧琪」.
const REPLY = "好的，先列出要核对的几处，再逐条给证据。";

// captureShots runs one viewport/theme at a time: prepare resets this, setup reads it.
const legacy = { pinkie: false, blockedCount: 0, webGptStripped: 0 };

async function blockLegacyDeepThink({ page, pinkie }) {
  legacy.pinkie = pinkie;
  legacy.blockedCount = 0;
  legacy.webGptStripped = 0;
  // Registered first so it runs last: only documents are rewritten, everything
  // else falls back to the earlier mock-gateway routes (bootstrap config).
  await page.route("**/*", async (route) => {
    if (route.request().resourceType() !== "document") {
      return route.fallback();
    }
    const response = await route.fetch();
    const html = await response.text();
    const body = html.replace(WEB_GPT_TAG, () => {
      legacy.webGptStripped += 1;
      return "";
    });
    return route.fulfill({ response, body });
  });
  await page.route(BLOCKED, (route) => {
    legacy.blockedCount += 1;
    return route.fulfill({ status: 200, contentType: "text/javascript", body: "" });
  });
  await page.route(WEB_GPT, (route) =>
    route.fulfill({ status: 200, contentType: "text/javascript", body: "" }),
  );
}

const now = Date.now();
const sessionKey = "agent:main:current";
const scenario = {
  assistantName: "Pinkie",
  sessionKey,
  models: [{ provider: "openai", id: "gpt-5.5", name: "GPT-5.5" }],
  historyMessages: [
    {
      role: "user",
      content: [{ type: "text", text: "帮我把这份方案从头到尾审一遍。" }],
      timestamp: now - 4000,
    },
    {
      role: "assistant",
      model: "gpt-5.5",
      provider: "openai",
      content: [{ type: "text", text: REPLY }],
      stopReason: "stop",
      timestamp: now - 2000,
    },
  ],
  methodResponses: {
    "skills.status": {
      workspaceDir: "/mock/workspace",
      managedSkillsDir: "/mock/skills",
      skills: [],
    },
    "pinkie.session.lineage": { children: {}, states: {}, away: {} },
    "pinkie.session.title.metadata": { rows: {} },
    "pinkie.deepThink.arm": { armed: true },
    "pinkie.deepThink.disarm": {},
    "chat.abort": {},
    "sessions.list": {
      count: 1,
      defaults: { model: "gpt-5.5", modelProvider: "openai", contextTokens: null },
      path: "",
      ts: now,
      sessions: [
        {
          key: sessionKey,
          agentId: "main",
          kind: "direct",
          label: "当前对话",
          displayName: "当前对话",
          model: "gpt-5.5",
          modelProvider: "openai",
          lastMessagePreview: "逐条给证据",
          updatedAt: now,
        },
      ],
    },
  },
};

async function waitForLegacyBlocked(page) {
  const deadline = Date.now() + 30_000;
  while (legacy.blockedCount < 1 && Date.now() < deadline) {
    await page.waitForTimeout(100);
  }
  assert.ok(legacy.blockedCount >= 1, "laolao-deep-think.js requested and intercepted");
  assert.ok(legacy.webGptStripped >= 1, "laolao-web-gpt-collab.js <script> stripped");
  assert.equal(
    await page.evaluate(
      (names) =>
        names.some((name) => typeof window[name] === "function") ||
        document.querySelector(
          'script[src*="/laolao-web-gpt-collab.js"], .laolao-web-gpt-collab',
        ) !== null,
      ["__laolaoWebGptPrepareNextTurn", "__laolaoWebGptAllowNextSend"],
    ),
    false,
    "laolao-web-gpt-collab.js absent, so the native boot does not yield",
  );
}

async function waitForComposer(page) {
  await page.getByText(REPLY, { exact: true }).waitFor({ timeout: 30_000 });
  await page.locator(BTN).waitFor({ timeout: 30_000 });
  if (legacy.pinkie) {
    await waitForLegacyBlocked(page);
  }
  assert.equal(await page.locator(".laolao-deep-think-btn").count(), 0, "legacy button blocked");
  assert.equal(
    await page.evaluate(() => typeof window.Pinkie?.deepThink?.getTier),
    "function",
    "native window.Pinkie.deepThink present",
  );
}

async function openMenu(page) {
  await page.locator(BTN).click({ timeout: 30_000 });
  await page.locator(MENU).waitFor();
  assert.equal(await page.locator(BTN).getAttribute("aria-expanded"), "true");
  assert.equal(await page.locator(`${MENU} .pinkie-deep-think__item`).count(), 4);
}

await captureShots({
  name: "k6-deep-think-idle",
  route: "chat",
  scenario,
  prepare: blockLegacyDeepThink,
  async setup({ page }) {
    await waitForComposer(page);
  },
});

await captureShots({
  name: "k6-deep-think-open",
  route: "chat",
  scenario,
  prepare: blockLegacyDeepThink,
  async setup({ page }) {
    await waitForComposer(page);
    await openMenu(page);
  },
});

await captureShots({
  name: "k6-deep-think-selected",
  route: "chat",
  scenario,
  prepare: blockLegacyDeepThink,
  async setup({ page }) {
    await waitForComposer(page);
    await openMenu(page);
    await page.locator(`${MENU} .pinkie-deep-think__item[data-tier="full"]`).click();
    await page.locator(MENU).waitFor({ state: "detached" });
    assert.equal(await page.locator(BTN).getAttribute("data-tier"), "full");
    assert.equal(await page.locator(BTN).getAttribute("aria-pressed"), "true");
    assert.equal(
      await page.evaluate(() => window.Pinkie?.deepThink?.getTier()),
      "full",
      "tier fixed through window.Pinkie.deepThink",
    );
    // Reopen so the shot shows the checked tier in the menu.
    await openMenu(page);
    assert.equal(
      await page
        .locator(`${MENU} .pinkie-deep-think__item[data-tier="full"]`)
        .getAttribute("aria-checked"),
      "true",
    );
  },
});
