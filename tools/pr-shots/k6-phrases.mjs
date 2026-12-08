import assert from "node:assert/strict";
import { captureShots } from "./lib.mjs";

if ((process.env.SHOTS_MODE || "pinkie") !== "pinkie") {
  console.log("[k6-phrases] Skipping: requires SHOTS_MODE=pinkie");
  process.exit(0);
}

const now = Date.now();
const sessionKey = "agent:main:phrases-shot";
const userText = "请帮我把界面里的英文提示和系统状态全部中文化。";
const assistantText =
  "已经开启原生中文文案替换，按钮、工具名称与错误提示都会自动切换成自然的中文。";
const failureText = "The agent run failed before producing a reply.";

const scenario = {
  sessionKey,
  assistantName: "Assistant",
  models: [{ provider: "openai", id: "gpt-5.5", name: "GPT-5.5" }],
  historyMessages: [
    {
      role: "user",
      content: [{ type: "text", text: userText }],
      timestamp: now - 60_000,
    },
    {
      role: "assistant",
      content: [{ type: "text", text: assistantText }],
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
          label: "中文文案本地化",
          displayName: "中文文案本地化",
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

let interceptedJs = 0;
let strippedScriptTag = false;

// Runs before the initial navigation, so no reload is needed.
async function prepare({ page }) {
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

    await page.getByText(assistantText).first().waitFor({ state: "visible", timeout: 30_000 });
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

    // Detached container: verifies translation without leaving synthetic nodes on screen.
    const result = await page.evaluate((failure) => {
      const phrases = window.Pinkie.phrases;
      const container = document.createElement("div");
      const button = document.createElement("button");
      button.textContent = "New session";
      const notice = document.createElement("div");
      notice.textContent = failure;
      container.append(button, notice);
      phrases.localizeAddedSubtree(container);
      return {
        title: document.title,
        newSession: (button.textContent || "").trim(),
        failure: (notice.textContent || "").trim(),
      };
    }, failureText);

    assert.ok(
      !result.title.includes("OpenClaw"),
      `document.title should not contain "OpenClaw": ${result.title}`,
    );
    assert.equal(result.newSession, "新会话", '"New session" should localize to "新会话"');
    assert.ok(result.failure.length > 0, "failure notice should not be emptied");
    assert.ok(
      !/undefined|\[object /.test(result.failure),
      `failure notice should localize cleanly: ${result.failure}`,
    );
  },
});
