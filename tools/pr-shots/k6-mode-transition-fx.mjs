import assert from "node:assert/strict";
import { captureShots } from "./lib.mjs";

if ((process.env.SHOTS_MODE || "pinkie") !== "pinkie") {
  console.log("[k6-mode-transition-fx] Skipping: requires SHOTS_MODE=pinkie");
  process.exit(0);
}

const now = Date.now();
const SESSION_KEY = "agent:main:mtfx-shot";
const SESSION_TITLE = "下周发布会准备清单";
const ASSISTANT_REPLY =
  "好的，已按时间节点排好：先确认场地与演讲稿定稿，周三前完成演示视频联调，周五发出媒体与嘉宾最终提醒。";
const EXPECTED_MODES = ["chat", "project", "thinking", "learning", "unrestricted"];

// Per-page counters for the legacy assets blocked in prepare().
const interceptedByPage = new WeakMap();

const scenario = {
  sessionKey: SESSION_KEY,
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
    "sessions.list": {
      sessions: [
        {
          key: SESSION_KEY,
          agentId: "main",
          kind: "direct",
          label: SESSION_TITLE,
          displayName: SESSION_TITLE,
          model: "gpt-5.5",
          modelProvider: "openai",
          updatedAt: now,
        },
      ],
    },
  },
};

await captureShots({
  name: "k6-mode-transition-fx",
  route: "chat",
  scenario,
  widths: [1440, 820],
  async prepare({ page }) {
    // Block only this PR's legacy assets before the first load so the native engine must carry the behaviour.
    const counts = { js: 0, css: 0 };
    interceptedByPage.set(page, counts);
    await page.route(/\/laolao-mode-transition-fx\.js(?:\?|$)/, (route) => {
      counts.js += 1;
      return route.fulfill({ status: 200, contentType: "application/javascript", body: "" });
    });
    await page.route(/\/laolao-mode-transition-fx\.css(?:\?|$)/, (route) => {
      counts.css += 1;
      return route.fulfill({ status: 200, contentType: "text/css", body: "" });
    });
  },
  async setup({ page }) {
    await page.getByText(ASSISTANT_REPLY).first().waitFor({ state: "visible", timeout: 30_000 });
    await page
      .locator("#laolao-splash")
      .waitFor({ state: "hidden", timeout: 30_000 })
      .catch(() => {});

    const counts = interceptedByPage.get(page);
    assert.ok(counts, "legacy asset interception should be installed in prepare()");
    const interceptedJs = counts.js;
    const interceptedCss = counts.css;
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

    // Probe the native stylesheet with a hidden element that is removed immediately.
    const probe = await page.evaluate(() => {
      const wrapper = document.createElement("div");
      wrapper.className = "laolao-mode-transition laolao-mode-transition--fx";
      wrapper.setAttribute("aria-hidden", "true");
      wrapper.style.visibility = "hidden";
      const gl = document.createElement("canvas");
      gl.className = "laolao-mode-transition__gl";
      wrapper.append(gl);
      document.body.append(wrapper);
      try {
        const style = getComputedStyle(gl);
        return {
          position: style.position,
          pointerEvents: style.pointerEvents,
          zIndex: style.zIndex,
        };
      } finally {
        wrapper.remove();
      }
    });
    assert.equal(
      probe.position,
      "absolute",
      "native mode-transition-fx.css should position .laolao-mode-transition__gl absolutely",
    );
    assert.equal(
      probe.pointerEvents,
      "none",
      "native mode-transition-fx.css should disable pointer events on .laolao-mode-transition__gl",
    );
    assert.equal(
      probe.zIndex,
      "0",
      "native mode-transition-fx.css should set z-index 0 on .laolao-mode-transition__gl",
    );
  },
});
