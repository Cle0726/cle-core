import assert from "node:assert/strict";
import { captureShots } from "./lib.mjs";

if ((process.env.SHOTS_MODE || "pinkie") !== "pinkie") {
  console.log("[k6-mode-transition-fx] Skipping: requires SHOTS_MODE=pinkie");
  process.exit(0);
}

const now = Date.now();
const CHAT_SESSION = "agent:main:main";
const METRE_SESSION = "agent:metre:main";
const SESSION_TITLE = "下周发布会准备清单";
const ASSISTANT_REPLY =
  "好的，已按时间节点排好：先确认场地与演讲稿定稿，周三前完成演示视频联调，周五发出媒体与嘉宾最终提醒。";
const EXPECTED_MODES = ["chat", "project", "thinking", "learning", "unrestricted"];

const isRoundTrip = (width, theme) => width === 1440 && theme === "light";
const checksByPage = new WeakMap();

function sessionsList(key, label) {
  return {
    count: 1,
    defaults: { contextTokens: null, model: "gpt-5.5", modelProvider: "openai" },
    path: "",
    sessions: [
      {
        contextTokens: null,
        displayName: label,
        hasActiveRun: false,
        key,
        kind: "direct",
        label,
        model: "gpt-5.5",
        modelProvider: "openai",
        status: "done",
        totalTokens: 0,
        updatedAt: now,
      },
    ],
    ts: now,
  };
}

const chatSessions = sessionsList(CHAT_SESSION, SESSION_TITLE);
const metreSessions = sessionsList(METRE_SESSION, "Metre");

const scenario = {
  activeMode: "chat",
  sessionKey: CHAT_SESSION,
  assistantName: "Pinkie",
  models: [{ provider: "openai", id: "gpt-5.5", name: "GPT-5.5" }],
  historyMessages: [
    {
      role: "user",
      content: [{ type: "text", text: "帮我把下周的产品发布会准备清单按优先级排一下。" }],
      timestamp: now - 60_000,
    },
    {
      role: "assistant",
      content: [{ type: "text", text: ASSISTANT_REPLY }],
      model: "gpt-5.5",
      provider: "openai",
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
    "pinkie.guard.metreStatus": { locked: false, required: false, unlocked: true },
    "sessions.list": {
      cases: [
        { match: { agentId: "metre" }, response: metreSessions },
        { match: { agentId: "main" }, response: chatSessions },
        { match: {}, response: chatSessions },
      ],
    },
  },
};

async function switchThroughMenu(page, mode, fromSessionKey, sessionKey, errors) {
  const journal = await page.evaluateHandle((targetMode) => {
    const controller = new AbortController();
    const trace = { controller, doc: document, timeOrigin: performance.timeOrigin, events: [] };
    for (const [step, type] of [
      ["start", "laolao:mode-transition-start"],
      ["handoff", "laolao:mode-session-handoff"],
      ["change", "laolao:modechange"],
      ["finished", "laolao:mode-transition-finished"],
    ]) {
      window.addEventListener(
        type,
        (event) => {
          if (event.detail?.mode !== targetMode) {
            return;
          }
          trace.events.push({ step, ...event.detail });
          if (step !== "handoff") {
            return;
          }
          // The real switcher raises handoff after both ready and covered settle,
          // but before it changes the URL or stamps data-navigation on this node.
          const selector =
            targetMode === "metre"
              ? ".pk-metre-transition"
              : ".laolao-mode-transition--fx.laolao-mode-transition--chat";
          const overlay = document.querySelector(selector);
          const canvas = overlay?.querySelector(
            targetMode === "metre" ? "canvas" : "canvas.laolao-mode-transition__gl",
          );
          const box = overlay?.getBoundingClientRect();
          const layout = overlay && getComputedStyle(overlay);
          const canvasStyle = canvas && getComputedStyle(canvas);
          trace.overlay = overlay;
          trace.cover = {
            shell: layout && {
              position: layout.position,
              visibility: layout.visibility,
              display: layout.display,
              opacity: layout.opacity,
              bounds: [box.width, box.height],
            },
            candidates: Array.from(
              document.querySelectorAll(".laolao-mode-transition, .pk-metre-transition"),
              (candidate) => candidate.className,
            ),
            visible: Boolean(
              overlay?.isConnected &&
              layout?.display !== "none" &&
              layout?.visibility === "visible" &&
              Number(layout?.opacity) > 0 &&
              box?.width >= innerWidth * 0.9 &&
              box?.height >= innerHeight * 0.9,
            ),
            canvas: canvas instanceof HTMLCanvasElement && canvas.width > 0 && canvas.height > 0,
            fxStyle: canvasStyle && [
              canvasStyle.position,
              canvasStyle.pointerEvents,
              canvasStyle.zIndex,
            ],
          };
        },
        { signal: controller.signal },
      );
    }
    return trace;
  }, mode);
  try {
    await page.locator("button.laolao-mode-switcher").click();
    await page.locator('.laolao-mode-menu__option[data-mode="' + mode + '"]').click();
    await page.waitForFunction(
      (trace) => trace.events.some(({ step }) => step === "finished"),
      journal,
      { timeout: 25_000 },
    );
    const proof = await journal.evaluate((trace) => ({
      events: trace.events,
      sameDocument: trace.doc === document && trace.timeOrigin === performance.timeOrigin,
      session: new URLSearchParams(location.search).get("session"),
      mode: document.documentElement.getAttribute("data-laolao-mode"),
      pending: document.documentElement.hasAttribute("data-laolao-mode-pending"),
      cover: trace.cover,
      navigation: trace.overlay?.dataset.navigation,
      overlayRemoved: trace.overlay?.isConnected === false,
    }));
    assert.deepEqual(
      proof.events.map(({ step }) => step),
      ["start", "handoff", "change", "finished"],
    );
    assert.equal(proof.events[0].fromSessionKey, fromSessionKey);
    assert.equal(proof.events[1].sessionKey, sessionKey);
    assert.equal(proof.events[3].sessionKey, sessionKey);
    assert.equal(proof.sameDocument, true, mode + ": did not stay in the same document");
    assert.equal(proof.session, sessionKey, mode + ": route did not reach the real session");
    assert.equal(proof.mode, mode, mode + ": presentation never settled");
    assert.equal(proof.pending, false, mode + ": pending state was not cleared");
    assert.equal(
      proof.cover?.visible,
      true,
      mode + ": no real visible cover at handoff " + JSON.stringify(proof.cover),
    );
    assert.equal(proof.cover.canvas, true, mode + ": cover had no sized canvas surface");
    assert.match(
      proof.navigation ?? "",
      /^(router|history)$/,
      mode + ": legacy overlay handoff failed",
    );
    assert.equal(proof.overlayRemoved, true, mode + ": transition cover leaked after finish");
    if (mode === "chat") {
      assert.equal(proof.cover.shell.position, "fixed", "native cover is not viewport-fixed");
      assert.deepEqual(proof.cover.fxStyle, ["absolute", "none", "0"], "native WebGL CSS");
    }
    assert.deepEqual(errors, [], mode + ": runtime error during the real switch");
    console.log("[k6-mode-transition-fx] real menu handoff", mode, sessionKey, proof.navigation);
  } catch (error) {
    const events = await journal.evaluate((trace) => trace.events).catch(() => null);
    throw new Error(mode + ": real switch failed; " + JSON.stringify({ events, errors }), {
      cause: error,
    });
  } finally {
    await journal.evaluate((trace) => trace.controller.abort()).catch(() => {});
    await journal.dispose();
  }
}

await captureShots({
  name: "k6-mode-transition-fx",
  route: "chat",
  scenario,
  widths: [1440, 820],
  async prepare({ page, width, theme }) {
    // Block only this PR's legacy assets before the first load so the native engine must carry the behaviour.
    const checks = { js: 0, css: 0, errors: [] };
    checksByPage.set(page, checks);
    if (isRoundTrip(width, theme)) {
      // The shared screenshot harness defaults to reduced motion. This case
      // specifically needs the real cover, never the reduced-motion stub.
      await page.emulateMedia({ reducedMotion: "no-preference" });
    }
    await page.route(/\/laolao-mode-transition-fx\.js(?:\?|$)/, (route) => {
      checks.js += 1;
      return route.fulfill({ status: 200, contentType: "application/javascript", body: "" });
    });
    await page.route(/\/laolao-mode-transition-fx\.css(?:\?|$)/, (route) => {
      checks.css += 1;
      return route.fulfill({ status: 200, contentType: "text/css", body: "" });
    });
  },
  async setup({ page, width, theme }) {
    await page.getByText(ASSISTANT_REPLY).first().waitFor({ state: "visible", timeout: 30_000 });
    await page.locator("#laolao-splash").waitFor({ state: "hidden", timeout: 30_000 });

    const checks = checksByPage.get(page);
    assert.ok(checks, "legacy asset interception should be installed in prepare()");
    const interceptedJs = checks.js;
    const interceptedCss = checks.css;
    assert.ok(
      interceptedJs >= 1,
      `laolao-mode-transition-fx.js should be intercepted at least once (got ${interceptedJs})`,
    );
    assert.ok(
      interceptedCss >= 1,
      `laolao-mode-transition-fx.css should be intercepted at least once (got ${interceptedCss})`,
    );

    const api = await page.evaluate(async () => {
      const fx = window.PinkieModeTransitionFx;
      if (!fx) {
        return null;
      }
      let urls = [];
      if (typeof fx.assetUrls === "function") {
        const raw = await fx.assetUrls("project");
        if (typeof raw === "string") {
          urls = [raw];
        } else if (Array.isArray(raw)) {
          urls = raw.filter((value) => typeof value === "string");
        } else if (raw && typeof raw === "object") {
          urls = Object.values(raw).filter((value) => typeof value === "string");
        }
      }
      return {
        frozen: Object.isFrozen(fx),
        hasSupported: "supported" in fx,
        warmType: typeof fx.warm,
        playType: typeof fx.play,
        assetUrlsType: typeof fx.assetUrls,
        modes: Array.isArray(fx.modes) ? [...fx.modes] : null,
        urls,
        baseUrl: location.href,
      };
    });

    assert.ok(api, "window.PinkieModeTransitionFx should exist");
    assert.equal(api.frozen, true, "PinkieModeTransitionFx should be frozen");
    assert.equal(api.hasSupported, true, "PinkieModeTransitionFx should expose supported");
    assert.equal(api.warmType, "function", "PinkieModeTransitionFx.warm should be a function");
    assert.equal(api.playType, "function", "PinkieModeTransitionFx.play should be a function");
    assert.equal(
      api.assetUrlsType,
      "function",
      "PinkieModeTransitionFx.assetUrls should be a function",
    );
    assert.ok(Array.isArray(api.modes), "PinkieModeTransitionFx.modes should be an array");
    assert.equal(api.modes.length, 5, "PinkieModeTransitionFx.modes should list 5 modes");
    for (const mode of EXPECTED_MODES) {
      assert.ok(api.modes.includes(mode), `PinkieModeTransitionFx.modes should include ${mode}`);
    }
    assert.ok(api.urls.length > 0, 'assetUrls("project") should return at least one URL');
    for (const url of api.urls) {
      assert.doesNotThrow(
        () => new URL(url, api.baseUrl),
        `assetUrls("project") returned an invalid URL: ${url}`,
      );
    }

    if (isRoundTrip(width, theme)) {
      const actual = await page.evaluate(() => ({
        legacy: Boolean(document.querySelector('script[src*="/laolao-mode-switcher.js"]')),
        reduced:
          matchMedia("(prefers-reduced-motion: reduce)").matches ||
          document.documentElement.hasAttribute("data-pinkie-reduce-motion") ||
          Boolean(window.PinkieMotion?.reduced?.()),
        supported: window.PinkieModeTransitionFx.supported("chat"),
        mode: document.documentElement.getAttribute("data-laolao-mode"),
      }));
      assert.deepEqual(actual, { legacy: true, reduced: false, supported: true, mode: "chat" });
      page.on("pageerror", (error) => checks.errors.push(error.message));
      page.on("console", (message) => {
        if (message.type() === "error" && /mode switch failed|dataset/i.test(message.text())) {
          checks.errors.push(message.text());
        }
      });
      await switchThroughMenu(page, "metre", CHAT_SESSION, METRE_SESSION, checks.errors);
      await switchThroughMenu(page, "chat", METRE_SESSION, CHAT_SESSION, checks.errors);
      // Returning to the default chat can open its real startup page. Resume
      // the same conversation through its card; a hidden transcript is not proof.
      const reply = page.getByText(ASSISTANT_REPLY, { exact: true }).filter({ visible: true });
      const resume = page
        .getByRole("region", { name: "继续之前的工作" })
        .getByTitle(SESSION_TITLE, { exact: true })
        .filter({ visible: true });
      await reply.or(resume).first().waitFor({ state: "visible", timeout: 15_000 });
      if (!(await reply.first().isVisible())) {
        await resume.click();
      }
      await reply.first().waitFor({ state: "visible", timeout: 15_000 });
      assert.equal(new URL(page.url()).searchParams.get("session"), CHAT_SESSION);
    }
  },
});
