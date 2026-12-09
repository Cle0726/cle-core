// K6: window.__laolaoAskUser compat bridge (ask-user-boot.ts, installed from main.ts).
//
// The question card is native since #93; this PR publishes the global the legacy
// laolao-ask-user.js used to own, so laolao-native.js keeps reading
// `__laolaoAskUser.parseRecord(...)` after the injection is deleted.
//
// Legacy injection blocked: every request for
//   laolao-ask-user.js
//   laolao-ask-user.css
// is answered with an empty 200. The script fails unless the .js was requested
// and blocked (the .css is blocked if the head fragment asks for it), unless
// the native card for the seeded unanswered ask_user result is on screen, and
// unless the bridge (only cle-core can publish it once the injection is
// blocked) parses the record and reports the card as `current`.
import { captureShots } from "./lib.mjs";

const now = Date.now();
const sessionKey = "agent:project:dashboard:current";
const BLOCKED_RE = /\/laolao-ask-user\.(js|css)(?:\?|$)/;
const ASK_USER_GLOBAL = "__laolaoAskUser";
const CLOSED_STORE = "laolao:ask-user:closed:v1";
const ASK_TEXT =
  '[[PINKIE_ASK_V1]]{"id":"ask-k6-bridge","question":"用哪个配色？","options":[' +
  '{"label":"暖粉","description":"偏暖，适合展示"},' +
  '{"label":"冷蓝","description":"偏冷静，适合报表"}]}\n' +
  "已把问题展示给用户，正在等用户选择。";

const scenario = {
  assistantName: "Pinkie",
  sessionKey,
  models: [{ provider: "openai", id: "gpt-5.5", name: "GPT-5.5" }],
  historyMessages: [
    {
      role: "user",
      content: [{ type: "text", text: "帮我把这份报表整理一下。" }],
      timestamp: now - 5000,
    },
    {
      role: "assistant",
      content: [
        { type: "text", text: "开始前想先确认一下方向。" },
        {
          type: "toolCall",
          id: "ask-k6-bridge",
          name: "ask_user",
          arguments: { question: "用哪个配色？" },
        },
      ],
      stopReason: "toolUse",
      timestamp: now - 4000,
    },
    {
      role: "toolResult",
      toolCallId: "ask-k6-bridge",
      toolName: "ask_user",
      content: ASK_TEXT,
      timestamp: now - 3000,
    },
    // A real ask_user turn ends normally after the tool result (laolao-native.js:
    // "the final event carries text only; a pending ask_user lives in history").
    // Without this final message the timeline marks the process "已中断".
    {
      role: "assistant",
      content: [{ type: "text", text: "选好了告诉我，我就按你选的来。" }],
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
          lastMessagePreview: "用哪个配色？",
          updatedAt: now,
        },
      ],
    },
  },
};

await captureShots({
  name: "k6-ask-user",
  route: "chat",
  scenario,
  async setup({ page }) {
    const blocked = new Set();
    await page.route(BLOCKED_RE, (route) => {
      const file = new URL(route.request().url()).pathname.split("/").pop();
      blocked.add(file);
      return route.fulfill({
        status: 200,
        contentType: file.endsWith(".css") ? "text/css" : "text/javascript",
        body: "",
      });
    });
    // The first load (before setup) already ran the legacy injection, which shares
    // CLOSED_STORE with the native card and marks the seeded ask closed on any close
    // (mode change / session switch). Clear it so the reload starts like a fresh tab,
    // then reload with the injection blocked.
    const staleClosed = await page.evaluate((store) => {
      const value = localStorage.getItem(store);
      localStorage.removeItem(store);
      return value;
    }, CLOSED_STORE);
    console.log(`k6-ask-user: cleared ${CLOSED_STORE} left by the first load: ${staleClosed}`);
    await page.goto(new URL(`chat?session=${encodeURIComponent(sessionKey)}`, page.url()).href);
    await page.getByText("开始前想先确认一下方向。", { exact: true }).first().waitFor({
      timeout: 30_000,
    });
    if (!blocked.has("laolao-ask-user.js")) {
      throw new Error("legacy laolao-ask-user.js was not requested/blocked");
    }

    // Native card restored from history (drawn by components/ask-user-card.ts).
    const card = page.locator(".laolao-ask__question", { hasText: "用哪个配色？" }).first();
    await card.waitFor({ state: "visible", timeout: 30_000 }).catch(async (error) => {
      const seen = await page.evaluate((store) => {
        const askCard = document.querySelector("laolao-ask-card");
        return {
          closed: localStorage.getItem(store),
          mode: document.documentElement.getAttribute("data-laolao-mode"),
          askCard: askCard ? askCard.outerHTML.slice(0, 200) : null,
        };
      }, CLOSED_STORE);
      throw new Error(`native ask card not visible: ${JSON.stringify(seen)}`, { cause: error });
    });
    await page.locator(".laolao-ask__option").nth(1).waitFor({ state: "visible" });
    // Playwright's "visible" also holds for a card parked off screen (the native
    // card is position: fixed and was unplaced before ask-user-position.ts), so
    // require the whole card inside the viewport, after the splash is gone.
    await page.locator("#laolao-splash").waitFor({ state: "hidden", timeout: 30_000 });
    await page
      .waitForFunction(
        () => {
          const el = document.querySelector(".laolao-ask");
          if (!el || getComputedStyle(el).visibility === "hidden") {
            return false;
          }
          const r = el.getBoundingClientRect();
          return (
            r.height > 0 &&
            r.top >= 0 &&
            r.left >= 0 &&
            r.bottom <= innerHeight &&
            r.right <= innerWidth
          );
        },
        null,
        { timeout: 30_000 },
      )
      .catch(async (error) => {
        const box = await page.evaluate(() => {
          const el = document.querySelector(".laolao-ask");
          const r = el?.getBoundingClientRect();
          return r
            ? {
                top: r.top,
                left: r.left,
                width: r.width,
                height: r.height,
                vh: innerHeight,
                style: el.getAttribute("style"),
              }
            : null;
        });
        throw new Error(`native ask card is not inside the viewport: ${JSON.stringify(box)}`, {
          cause: error,
        });
      });
    // Both options on screen too (the card's max-height could clip them), and the
    // unanswered question must not be shown as an interrupted run.
    const onScreen = await page.evaluate(() =>
      [...document.querySelectorAll(".laolao-ask .laolao-ask__option")].map((el) => {
        const r = el.getBoundingClientRect();
        return r.height > 0 && r.top >= 0 && r.bottom <= innerHeight && r.right <= innerWidth;
      }),
    );
    if (onScreen.length !== 2 || onScreen.includes(false)) {
      throw new Error(`ask card options not all on screen: ${JSON.stringify(onScreen)}`);
    }
    if (await page.getByText("已中断").count()) {
      throw new Error("unanswered ask_user turn is rendered as 已中断");
    }

    const bridge = await page.evaluate(
      ([text, key]) => {
        const api = globalThis[key];
        if (!api || typeof api.parseRecord !== "function") {
          return { ok: false, why: "window.__laolaoAskUser.parseRecord missing" };
        }
        const parsed = api.parseRecord(text);
        const current = api.current;
        return {
          ok: parsed?.question === "用哪个配色？" && parsed.options?.length === 2,
          why: `parsed=${JSON.stringify(parsed)}`,
          current: current ? { id: current.id, question: current.question } : null,
          rejects: api.parseRecord("普通工具结果") === null,
        };
      },
      [ASK_TEXT, ASK_USER_GLOBAL],
    );
    if (!bridge.ok || !bridge.rejects) {
      throw new Error(`ask-user bridge parse failed: ${bridge.why}`);
    }
    if (bridge.current?.question !== "用哪个配色？") {
      throw new Error(`bridge.current does not follow the native card: ${JSON.stringify(bridge)}`);
    }
  },
});
