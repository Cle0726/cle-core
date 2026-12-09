// K6 metre-engine (1/3): the Metre「引擎」chip under the composer and the engine
// menu it opens, drawn by cle-core (ui/src/lib/metre-engine, installed from
// main.ts via metre-engine-boot.ts) instead of laolao-metre-engine.js.
//
// Legacy injection blocked: every request for
//   laolao-metre-engine.js   (answered with `document.currentScript?.remove();`,
//                             so its own <script> tag leaves the page too —
//                             the native layer stands down while that tag exists)
//   laolao-metre-engine.css  (answered with an empty 200)
// laolao-metre-engine-upstream.js is not blocked (separate file, #504).
// The script fails unless both files were requested and blocked, no legacy
// <script> tag is left, Pinkie.metreEngine was published, and exactly one chip
// is in the composer controls.
import { captureShots } from "./lib.mjs";

const now = Date.now();
const sessionKey = "agent:metre:dashboard:current";
const BLOCKED = ["laolao-metre-engine.js", "laolao-metre-engine.css"];
const BLOCKED_RE = /\/laolao-metre-engine\.(js|css)(?:\?|$)/;

const catalog = {
  enabled: true,
  running: true,
  engines: [
    {
      id: "claudeAgent",
      name: "Claude Code",
      state: "ready",
      plan: "Claude Max",
      version: "2.1.0",
      models: [
        { slug: "claude-sonnet-5-5", name: "Sonnet 5.5", isDefault: true },
        { slug: "claude-opus-5-5", name: "Opus 5.5" },
      ],
    },
    {
      id: "codex",
      name: "Codex",
      state: "ready",
      plan: "ChatGPT Plus Subscription",
      models: [{ slug: "gpt-5.5", name: "GPT-5.5", isDefault: true }],
    },
    { id: "antigravity", name: "Antigravity", state: "signin", text: "还没登录" },
    { id: "cursor", name: "Cursor", state: "missing", text: "还没安装" },
  ],
  levels: [
    { id: "full-access", name: "全放手" },
    { id: "auto", name: "自己判断" },
    { id: "auto-accept-edits", name: "改文件不问" },
    { id: "approval-required", name: "每步都问" },
  ],
  accountEngines: [{ id: "claudeAgent", name: "Claude Code" }],
};

const scenario = {
  assistantName: "Pinkie",
  sessionKey,
  models: [{ provider: "openai", id: "gpt-5.5", name: "GPT-5.5" }],
  historyMessages: [
    {
      role: "user",
      content: [{ type: "text", text: "把登录页的表单校验补上。" }],
      timestamp: now - 130_000,
    },
    {
      role: "assistant",
      model: "gpt-5.5",
      provider: "openai",
      content: [{ type: "text", text: "表单校验补好了。" }],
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
    "pinkie.guard.metreStatus": { locked: false, required: false, unlocked: true },
    "pinkie.session.lineage": { children: {}, states: {}, away: {} },
    "pinkie.session.title.metadata": { rows: {} },
    "pinkie.engines.catalog": catalog,
    "pinkie.engines.players": {
      players: [
        {
          id: "p1",
          name: "小提琴手",
          engine: "claudeAgent",
          model: "claude-opus-5-5",
          level: "auto-accept-edits",
        },
      ],
      roles: [],
    },
    "pinkie.engines.session": { pref: { engine: "metre", level: "full-access" } },
    "pinkie.engines.status": { enabled: true },
    "pinkie.engines.sessions": { sessions: [] },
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
          label: "表单校验",
          displayName: "表单校验",
          model: "gpt-5.5",
          modelProvider: "openai",
          lastMessagePreview: "表单校验补好了。",
          updatedAt: now,
        },
      ],
    },
  },
};

await captureShots({
  name: "k6-metre-engine-menu",
  route: "chat",
  scenario,
  async setup({ page }) {
    const blocked = new Set();
    await page.route(BLOCKED_RE, (route) => {
      const file = new URL(route.request().url()).pathname.split("/").pop();
      blocked.add(file);
      const js = file.endsWith(".js");
      return route.fulfill({
        status: 200,
        contentType: js ? "text/javascript" : "text/css",
        body: js ? "document.currentScript?.remove();" : "",
      });
    });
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
    await page.goto(new URL(`chat?session=${encodeURIComponent(sessionKey)}`, page.url()).href);
    await page.locator('html[data-laolao-mode="metre"]').waitFor({ state: "attached" });
    await page.getByText("表单校验补好了。", { exact: true }).first().waitFor({ timeout: 30_000 });

    const missing = BLOCKED.filter((file) => !blocked.has(file));
    if (missing.length) {
      throw new Error(`legacy injection not requested/blocked: ${missing.join(", ")}`);
    }
    const state = await page.evaluate(() => ({
      legacyTag: Boolean(document.querySelector('script[src*="laolao-metre-engine.js"]')),
      native: Boolean(globalThis.Pinkie?.metreEngine?.store),
    }));
    if (state.legacyTag) {
      throw new Error("legacy <script src=laolao-metre-engine.js> is still on the page");
    }
    if (!state.native) {
      throw new Error("Pinkie.metreEngine was not published by the cle-core module");
    }

    const chip = page.locator(".chat-main .agent-chat__composer-controls > .pk-eng-chip");
    await chip.waitFor({ timeout: 30_000 });
    // laolao-metre-perm.js draws its permission chip with the same base class
    // (`pk-eng-chip pk-perm-chip`); only the engine chip counts here.
    const chips = await page.locator(".pk-eng-chip:not(.pk-perm-chip)").count();
    if (chips !== 1) {
      throw new Error(`expected exactly one engine chip, found ${chips}`);
    }
    await chip.click();
    const menu = page.locator(".pk-eng-menu");
    await menu.locator(".pk-eng-menu__group").filter({ hasText: "还要设置一下" }).waitFor({
      timeout: 30_000,
    });
    await menu.getByText("小提琴手", { exact: true }).waitFor();
    await menu.locator(".pk-eng-menu__levels .pk-eng-seg").first().waitFor();
    // The drop-player x sits inside the player row at its right end, not as a wide box on a
    // line of its own (metre-keys gave it position: relative over the absolute placement).
    const player = menu.locator(".pk-eng-menu__item--player").first();
    const row = await player.boundingBox();
    const drop = await player.locator(".pk-eng-menu__drop").boundingBox();
    const inside =
      row &&
      drop &&
      drop.y >= row.y - 0.5 &&
      drop.y + drop.height <= row.y + row.height + 0.5 &&
      row.x + row.width - (drop.x + drop.width) <= 16;
    if (!inside) {
      throw new Error(
        `drop button not at the player row's right end: row ${JSON.stringify(row)} drop ${JSON.stringify(drop)}`,
      );
    }
    // the menu fades/settles before the shot
    await page.waitForTimeout(600);
  },
});
