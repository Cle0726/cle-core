// K6: Metre engine-drawer「Ship」bar (提交… / 开 PR…)
// (ported from laolao-metre-ship.js, now installed from main.ts via metre-ship-boot.ts).
//
// Shot at 1440 and 820, day / night. Pinkie mode only: the bar lives in the skin's engine drawer (.pk-eng-drawer,
// drawn by laolao-metre-engine.js), which bare mode does not have. The real
// engine stage needs a long chain of pinkie.engines.* calls to open, so — like
// 54-run-status.mjs — the script places the drawer with the injection's own
// markup (laolao-metre-engine.js mountStage) inside .chat-main; its styles come
// from the bundle's laolao-metre-engine.css. Only the Ship bar is under test:
// the cle-core module finds the drawer through the shared Pinkie.domWatch and
// adds the bar itself.
//
// Legacy injection blocked (17:32 rule): every request for
//   laolao-metre-ship.js
//   laolao-metre-ship.css
// is answered with an empty 200, so the bar in the shot is drawn by the
// cle-core module. The script fails unless both files were requested and
// blocked, and unless Pinkie.metre.ship is the cle-core bridge (it has
// dispose(), the legacy object does not).
import { captureShots } from "./lib.mjs";

const now = Date.now();
const sessionKey = "agent:metre:dashboard:current";
const BLOCKED = ["laolao-metre-ship.js", "laolao-metre-ship.css"];
const BLOCKED_RE = /\/laolao-metre-ship\.(js|css)(?:\?|$)/;

const scenario = {
  assistantName: "Pinkie",
  sessionKey,
  models: [{ provider: "openai", id: "gpt-5.5", name: "GPT-5.5" }],
  historyMessages: [
    {
      role: "user",
      content: [{ type: "text", text: "把重连退避的抖动改好。" }],
      timestamp: now - 130_000,
    },
    {
      role: "assistant",
      model: "gpt-5.5",
      provider: "openai",
      content: [{ type: "text", text: "改好了，两个文件，还没提交。" }],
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
    "pinkie.engines.ship.status": {
      ready: true,
      branch: "win/reconnect-jitter",
      files: [
        { status: "M", file: "apps/metre-web/src/transport/reconnect.ts" },
        { status: "A", file: "apps/metre-web/src/transport/reconnect.test.ts" },
      ],
      canCommit: true,
      commitToken: "mock-commit-token",
      canPr: false,
      prWhy: "还有没提交的改动，先提交。",
    },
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
          label: "重连抖动",
          displayName: "重连抖动",
          model: "gpt-5.5",
          modelProvider: "openai",
          lastMessagePreview: "改好了，两个文件，还没提交。",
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
  name: "k6-metre-ship",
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
      .getByText("改好了，两个文件，还没提交。", { exact: true })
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

    const bar = page.locator(".pk-eng-drawer .pk-ship");
    await bar.waitFor({ timeout: 30_000 });
    await bar
      .locator(".pk-ship__where")
      .filter({ hasText: "win/reconnect-jitter · 2 个文件没提交" })
      .waitFor({ timeout: 30_000 });
    await bar.getByText("开 PR：还有没提交的改动，先提交。").waitFor();
    await bar.getByRole("button", { name: "提交…" }).click();
    await bar.locator(".pk-ship__ask .pk-ship__files li").nth(1).waitFor();
    await bar.getByLabel("提交说明").fill("fix: 抖动只加在下限上");
    await page.waitForTimeout(300);
  },
});
