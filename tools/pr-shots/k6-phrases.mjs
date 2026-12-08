import assert from "node:assert/strict";
import { captureShots } from "./lib.mjs";

if ((process.env.SHOTS_MODE || "pinkie") !== "pinkie") {
  console.log("[k6-phrases] Skipping: requires SHOTS_MODE=pinkie");
  process.exit(0);
}

const now = Date.now();
const sessionKey = "agent:main:phrases-shot";
const assistantReply = "上海今天多云 12–17°C，明天午后有短时小雨，出门带把折伞更稳妥。";
// FAILURE_SENTINEL: left as the last message so native boot rewrites it on screen.
const failureText = "The agent run failed before producing a reply.";
const localizedFailure = "这次模型调用失败，碧琪暂时没能完成回复。";

const scenario = {
  sessionKey,
  assistantName: "Assistant",
  models: [{ provider: "openai", id: "gpt-5.5", name: "GPT-5.5" }],
  historyMessages: [
    {
      role: "user",
      content: [{ type: "text", text: "帮我查一下上海明天的降雨概率，顺便看看今天气温。" }],
      timestamp: now - 120_000,
    },
    {
      role: "assistant",
      stopReason: "toolUse",
      content: [
        { type: "text", text: "我先帮你查一下。" },
        {
          type: "toolCall",
          id: "search-1",
          name: "web_search",
          arguments: { query: "上海 明天 降雨概率", count: 3 },
        },
      ],
      timestamp: now - 110_000,
    },
    {
      role: "toolResult",
      toolCallId: "search-1",
      toolName: "web_search",
      content: "上海今天多云 12–17°C，明天局部小雨。",
      timestamp: now - 100_000,
    },
    {
      role: "assistant",
      stopReason: "stop",
      model: "gpt-5.5",
      provider: "openai",
      content: [{ type: "text", text: assistantReply }],
      timestamp: now - 90_000,
    },
    {
      role: "user",
      content: [{ type: "text", text: "顺便再帮我查一下后天清晨的高铁晚点提醒。" }],
      timestamp: now - 60_000,
    },
    {
      role: "assistant",
      content: [{ type: "text", text: failureText }],
      timestamp: now - 30_000,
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
    "sessions.list": {
      sessions: [
        {
          key: sessionKey,
          agentId: "main",
          kind: "direct",
          label: "出行天气查询",
          displayName: "出行天气查询",
          lastMessagePreview: "上海今天多云 12–17°C",
          model: "gpt-5.5",
          modelProvider: "openai",
          updatedAt: now,
        },
      ],
    },
  },
};

// phrases-boot.ts skips native boot when the legacy desk script tag is present
// after DOMContentLoaded, so the served document must not reference it at all.
const LEGACY_PHRASES_SCRIPT_TAG =
  /<script\b[^>]*\bsrc=["'][^"']*\/laolao-phrases\.js[^"']*["'][^>]*>\s*<\/script>/gi;

const TOOL_SURFACE_SELECTOR =
  ".chat-activity-group__label, .chat-tool-msg-summary__label, .chat-tool-card";
// Pinkie mode: laolao-cle-stage.js wraps tool calls in a collapsed <details class="pinkie-process">.
const PROCESS_CARD_SELECTOR = "details.pinkie-process";
const PROCESS_SURFACE_SELECTOR = "details.pinkie-process .cle-run, details.pinkie-process summary";
const RAW_CHECK_SELECTOR = `${TOOL_SURFACE_SELECTOR}, details.pinkie-process .cle-run`;
const VISIBLE_TOOL_SELECTOR = `${TOOL_SURFACE_SELECTOR}, ${PROCESS_SURFACE_SELECTOR}`
  .split(",")
  .map((selector) => `${selector.trim()}:visible`)
  .join(", ");
const LOCALIZED_TOOL_WORDING = /工具|搜了|查了/;
// Raw tool names / English labels only; the query detail after a localized label is expected.
const RAW_TOOL_WORDING =
  /\b(?:web_search|web_fetch|read_file|write_file|tool_call|Tool call|Tool result|Web Search|Running tool)\b/i;

let interceptedJs = 0;
let strippedScriptTag = false;

// Runs before the initial navigation, so no reload is needed.
async function prepare({ page }) {
  interceptedJs = 0;
  strippedScriptTag = false;
  await page.route(/\/laolao-phrases\.js(?:\?|$)/, async (route) => {
    interceptedJs += 1;
    await route.fulfill({
      status: 200,
      contentType: "application/javascript",
      body: "",
    });
  });
  // Registered last, so Playwright consults it first; non-documents fall back.
  await page.route("**/*", async (route) => {
    if (route.request().resourceType() !== "document") {
      await route.fallback();
      return;
    }
    const response = await route.fetch();
    const html = await response.text();
    const body = html.replace(LEGACY_PHRASES_SCRIPT_TAG, () => {
      strippedScriptTag = true;
      return "";
    });
    await route.fulfill({ response, body });
  });
}

await captureShots({
  name: "k6-phrases",
  route: "chat",
  scenario,
  widths: [1440, 820],
  prepare,
  async setup({ page }) {
    assert.equal(
      strippedScriptTag,
      true,
      `laolao-phrases.js script tag should be stripped from the document (intercepted JS requests: ${interceptedJs})`,
    );
    const noLegacyTag = await page.evaluate(
      () => document.querySelector('script[src*="/laolao-phrases.js"]') === null,
    );
    assert.equal(noLegacyTag, true, "document should not contain a laolao-phrases.js script tag");
    await page.waitForFunction(() => Boolean(window.Pinkie?.phrases), null, { timeout: 15_000 });

    await page.getByText(assistantReply).first().waitFor({ state: "visible", timeout: 30_000 });
    await page.getByText(localizedFailure).first().waitFor({ state: "visible", timeout: 30_000 });
    await page
      .locator("#laolao-splash")
      .waitFor({ state: "hidden", timeout: 10_000 })
      .catch(() => {});

    const api = await page.evaluate(() => {
      const phrases = window.Pinkie?.phrases;
      return {
        exists: Boolean(phrases),
        frozen: phrases ? Object.isFrozen(phrases) : false,
        localizeWholePage: typeof phrases?.localizeWholePage,
        localizeAddedSubtree: typeof phrases?.localizeAddedSubtree,
        syncFailureCards: typeof phrases?.syncFailureCards,
      };
    });
    assert.equal(api.exists, true, "window.Pinkie.phrases should exist");
    assert.equal(api.frozen, true, "window.Pinkie.phrases should be frozen");
    assert.equal(api.localizeWholePage, "function", "localizeWholePage should be exposed");
    assert.equal(api.localizeAddedSubtree, "function", "localizeAddedSubtree should be exposed");
    assert.equal(api.syncFailureCards, "function", "syncFailureCards should be exposed");

    // (a) Button: "New session" / "Send" rendered in Chinese in the live DOM.
    const buttonTexts = await page.evaluate(() =>
      [...document.querySelectorAll(".sidebar-new-session, button")]
        .map((node) => (node.textContent || "").trim())
        .filter((text) => text.includes("新会话") || text.includes("发送")),
    );
    assert.ok(
      buttonTexts.length > 0,
      'live DOM should contain a localized "新会话" or "发送" button',
    );
    // At 820px the sidebar may be collapsed off-canvas; only require visibility on wide layouts.
    const viewportWidth = page.viewportSize()?.width ?? 0;
    if (viewportWidth >= 1440) {
      await page
        .locator(".sidebar-new-session:visible, button:visible")
        .filter({ hasText: /新会话|发送/ })
        .first()
        .waitFor({ state: "visible", timeout: 10_000 });
    }

    // Pinkie mode: open the collapsed process card(s) so tool labels inside become visible.
    await page
      .locator(`${PROCESS_CARD_SELECTOR}, ${TOOL_SURFACE_SELECTOR}`)
      .first()
      .waitFor({ state: "attached", timeout: 15_000 })
      .catch(() => {});
    const processCard = page.locator(PROCESS_CARD_SELECTOR).first();
    if ((await processCard.count()) > 0) {
      await page.evaluate(() => {
        for (const d of document.querySelectorAll("details.pinkie-process")) {
          d.open = true;
        }
      });
    }

    // (b) Tool activity: the web_search label is localized (plain group or Pinkie process card).
    await page
      .locator(VISIBLE_TOOL_SELECTOR)
      .filter({ hasText: LOCALIZED_TOOL_WORDING })
      .first()
      .waitFor({ state: "visible", timeout: 15_000 });
    const visibleToolTexts = await page.locator(VISIBLE_TOOL_SELECTOR).allInnerTexts();
    assert.ok(
      visibleToolTexts.some((text) => LOCALIZED_TOOL_WORDING.test(text)),
      `tool activity label should be localized: ${JSON.stringify(visibleToolTexts)}`,
    );
    const toolTexts = await page.evaluate(
      (selector) =>
        [...document.querySelectorAll(selector)].map((node) => (node.textContent || "").trim()),
      RAW_CHECK_SELECTOR,
    );
    assert.ok(
      !toolTexts.some((text) => RAW_TOOL_WORDING.test(text)),
      `tool activity should not show raw English labels: ${JSON.stringify(toolTexts)}`,
    );

    // (c) Error notice: the failure sentinel is visibly rewritten in the thread.
    const visibleText = await page.evaluate(() => document.body.textContent || "");
    assert.ok(
      visibleText.includes(localizedFailure),
      "localized failure notice should be visible on screen",
    );
    assert.ok(
      !visibleText.includes(failureText),
      "raw English failure sentinel should not be visible on screen",
    );

    const title = await page.evaluate(() => document.title);
    assert.ok(
      !title.includes("OpenClaw"),
      `document.title should not contain "OpenClaw": ${title}`,
    );
  },
});
