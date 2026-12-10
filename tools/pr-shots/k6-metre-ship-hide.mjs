// K6: Metre engine-drawer「Ship」bar is hidden when Ship cannot be used
// (pinkie.engines.ship.status → ready: false, e.g. not a git repo).
//
// Shot at 1440 and 820, day / night. Pinkie mode only, set up like
// k6-metre-ship.mjs: the drawer is placed with laolao-metre-engine.js
// mountStage() markup inside .chat-main and the cle-core module adds the bar
// through the shared Pinkie.domWatch. The status answers ready: false with no
// `why`, which used to draw the grey「这里用不了。」note; now the whole bar must
// be hidden and that text must not appear anywhere on the page.
//
// Legacy injection blocked (17:32 rule): every request for
//   laolao-metre-ship.js
//   laolao-metre-ship.css
// is answered with an empty 200, so the bar under test is the cle-core one.
// The script fails unless both files were requested and blocked, and unless
// Pinkie.metre.ship is the cle-core bridge (it has dispose(), the legacy
// object does not).
import { captureShots } from "./lib.mjs";

const now = Date.now();
const sessionKey = "agent:metre:dashboard:current";
const BLOCKED = ["laolao-metre-ship.js", "laolao-metre-ship.css"];
const BLOCKED_RE = /\/laolao-metre-ship\.(js|css)(?:\?|$)/;
const UNUSABLE_TEXT = "这里用不了。";

const scenario = {
  assistantName: "Pinkie",
  sessionKey,
  models: [{ provider: "openai", id: "gpt-5.5", name: "GPT-5.5" }],
  historyMessages: [
    {
      role: "user",
      content: [{ type: "text", text: "看看这个目录里有什么。" }],
      timestamp: now - 130_000,
    },
    {
      role: "assistant",
      model: "gpt-5.5",
      provider: "openai",
      content: [{ type: "text", text: "看完了，这里不是 git 仓库。" }],
      stopReason: "stop",
      timestamp: now - 120_000,
    },
  ],
  methodResponses: {
    "skills.status": {
      workspaceDir: "/mock/workspace",
      managedSkillsDir: "/mock/skills",
      skills: [],
    },
    // The mode switcher derives Metre from agent:metre:* keys, and metre-lock
    // would send a locked Metre back to chat.
    "pinkie.guard.metreStatus": { locked: false, required: false, unlocked: true },
    "pinkie.session.lineage": { children: {}, states: {}, away: {} },
    "pinkie.session.title.metadata": { rows: {} },
    // Ship cannot be used here; no `why`, so the old bar fell back to「这里用不了。」.
    "pinkie.engines.ship.status": { ready: false },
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
          label: "看目录",
          displayName: "看目录",
          model: "gpt-5.5",
          modelProvider: "openai",
          lastMessagePreview: "看完了，这里不是 git 仓库。",
          updatedAt: now,
        },
      ],
    },
  },
};

// laolao-metre-engine.js mountStage(): the drawer part, shown (no `hidden`).
const DRAWER_HTML =
  '<aside class="pk-eng-drawer" aria-label="改动"><header class="pk-eng-drawer__head">' +
  '<span class="pk-eng-drawer__title">Changes</span><span class="pk-eng-drawer__sum">2 个文件 +14 −3</span>' +
  '<button type="button" class="pk-eng-drawer__close" aria-label="关上">×</button></header>' +
  '<div class="pk-eng-drawer__files"></div><pre class="pk-eng-diff"></pre></aside>';

await captureShots({
  name: "k6-metre-ship-hide",
  route: "chat",
  scenario,
  widths: [1440, 820],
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
    // captureShots seeds project mode; this init script runs after it, so the
    // next load boots straight into Metre (the only mode the bar shows in).
    await page.addInitScript(() => {
      localStorage.setItem("laolao:active-mode", "metre");
      localStorage.setItem("laolao.workspaceMode.v1", "metre");
      const markMetre = () => document.documentElement?.setAttribute("data-laolao-mode", "metre");
      markMetre();
      document.addEventListener("readystatechange", () => {
        if (document.readyState === "interactive") {
          markMetre();
        }
      });
    });
    // The bar reads the Metre session from ?session=.
    await page.goto(new URL(`chat?session=${encodeURIComponent(sessionKey)}`, page.url()).href);
    await page.locator('html[data-laolao-mode="metre"]').waitFor({ state: "attached" });
    await page
      .getByText("看完了，这里不是 git 仓库。", { exact: true })
      .first()
      .waitFor({ timeout: 30_000 });

    const missing = BLOCKED.filter((file) => !blocked.has(file));
    if (missing.length) {
      throw new Error(`legacy injection not requested/blocked: ${missing.join(", ")}`);
    }
    const native = await page.evaluate(
      () => typeof globalThis.Pinkie?.metre?.ship?.dispose === "function",
    );
    if (!native) {
      throw new Error("Pinkie.metre.ship is not the cle-core bridge");
    }

    await page.evaluate((html) => {
      document.documentElement.setAttribute("data-pk-engine", "on");
      const stage = document.createElement("section");
      stage.className = "pk-eng-stage pk-eng-stage--drawer";
      stage.setAttribute("aria-label", "引擎台");
      stage.innerHTML = `<div class="pk-eng-scroll"><div class="pk-eng-col"></div></div>${html}`;
      document.querySelector(".chat-main").append(stage);
    }, DRAWER_HTML);

    // The bar is attached by the native module, then hidden once the
    // ready: false status has loaded.
    const bar = page.locator(".pk-eng-drawer .pk-ship");
    await bar.waitFor({ state: "attached", timeout: 30_000 });
    await page.waitForFunction(
      () => {
        const drawer = document.querySelector(".pk-eng-drawer");
        const state = drawer && globalThis.Pinkie?.metre?.ship?.stateOf?.(drawer);
        return Boolean(state && !state.loading && state.data && state.data.ready === false);
      },
      undefined,
      { timeout: 30_000 },
    );
    await bar.waitFor({ state: "hidden", timeout: 30_000 });

    const check = await page.evaluate((text) => {
      const el = document.querySelector(".pk-eng-drawer .pk-ship");
      return {
        hidden: el?.hidden === true,
        display: el ? getComputedStyle(el).display : "",
        height: el ? el.getBoundingClientRect().height : -1,
        children: el ? el.childElementCount : -1,
        unusable: document.body.textContent.includes(text),
      };
    }, UNUSABLE_TEXT);
    if (!check.hidden || check.display !== "none" || check.height !== 0 || check.children !== 0) {
      throw new Error(`Ship bar is not hidden: ${JSON.stringify(check)}`);
    }
    if (check.unusable) {
      throw new Error(`「${UNUSABLE_TEXT}」 is still rendered`);
    }
    const drawerVisible = await page.locator(".pk-eng-drawer").isVisible();
    if (!drawerVisible) {
      throw new Error("Changes drawer is not visible");
    }
    await page.waitForTimeout(300);
  },
});
