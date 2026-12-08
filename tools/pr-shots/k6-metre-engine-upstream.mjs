// K6: the Metre engine menu's "whose model" row at the bottom of a model list
// -- ported from laolao-metre-engine-upstream.js as
// lib/metre-engine-upstream/upstream-menu.ts over the already-migrated
// metre-engine-upstream.ts, installed from main.ts via
// metre-engine-upstream-boot.ts (Pinkie.metreEngineUpstream + its
// pk-eng-upstream listener).
//
// Metre mode, 1440 and 820, day / night, two sets, both through the real menu
// (engine chip under the composer -> 能用 -> an engine -> its model list):
//   k6-metre-engine-upstream-switch-*    Codex: 改用本机网关 (switchable.to)
//   k6-metre-engine-upstream-disabled-*  Cursor: dimmed 改用本机网关 with the
//                                        reason (switchable.why)
//
// Legacy injection blocked (17:32 rule): every request for
//   laolao-metre-engine-upstream.js
// is answered with an empty 200 (it has no stylesheet; the menu's styles are
// laolao-metre-engine.css, which stays, as does laolao-metre-engine.js, the
// menu that dispatches pk-eng-upstream). The script fails unless the file was
// requested and blocked, Pinkie.metreEngineUpstream is the cle-core bridge
// (it has dispose()), and the menu shows exactly one upstream row.
import { captureShots } from "./lib.mjs";

const now = Date.now();
const sessionKey = "agent:metre:dashboard:current";
const BLOCKED = ["laolao-metre-engine-upstream.js"];
const BLOCKED_RE = /\/laolao-metre-engine-upstream\.js(?:\?|$)/;

const models = (slugs) => slugs.map((slug, i) => ({ slug, isDefault: i === 0 }));
const catalog = {
  enabled: true,
  running: true,
  levels: [],
  engines: [
    {
      id: "codex",
      name: "Codex",
      state: "ready",
      models: models(["openai/gpt-5.5-codex", "openai/gpt-5.5-mini"]),
      switchable: { to: "codex-pinkie" },
    },
    {
      id: "codex-pinkie",
      name: "Codex · 碧琪模型",
      state: "ready",
      upstream: "pinkie",
      driver: "codex",
      models: models(["mm/aws-quick/claude-opus-4-6-20260514"]),
    },
    {
      id: "cursor",
      name: "Cursor",
      state: "ready",
      models: models(["cursor/composer-2"]),
      switchable: { why: "Cursor 只认它自己的账号，换不了 API 密钥" },
    },
  ],
};

const scenario = {
  assistantName: "Pinkie",
  sessionKey,
  models: [{ provider: "openai", id: "gpt-5.5", name: "GPT-5.5" }],
  historyMessages: [
    {
      role: "user",
      content: [{ type: "text", text: "这段交给 Codex 做，用碧琪的模型。" }],
      timestamp: now - 130_000,
    },
    {
      role: "assistant",
      model: "gpt-5.5",
      provider: "openai",
      content: [{ type: "text", text: "在引擎菜单里选 Codex，模型列表最底下可以改用本机网关。" }],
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
    "pinkie.fs.status": {
      root: "/mock/cle-core",
      workspaceRoot: "/mock/workspace",
      name: "cle-core",
      bound: true,
      agentId: "metre",
    },
    "pinkie.fs.list": { entries: [] },
    "pinkie.engines.catalog": catalog,
    "pinkie.engines.players": { players: [] },
    "pinkie.engines.session": { pref: { engine: "metre" } },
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
          label: "换引擎",
          displayName: "换引擎",
          model: "gpt-5.5",
          modelProvider: "openai",
          lastMessagePreview: "在引擎菜单里选 Codex。",
          updatedAt: now,
        },
      ],
    },
  },
};

function shoot(name, engine, expectNote) {
  return captureShots({
    name,
    route: "chat",
    scenario,
    async setup({ page }) {
      const blocked = new Set();
      await page.route(BLOCKED_RE, (route) => {
        blocked.add(new URL(route.request().url()).pathname.split("/").pop());
        return route.fulfill({ status: 200, contentType: "text/javascript", body: "" });
      });
      // captureShots seeds project mode; this init script runs after it, so the
      // reload boots straight into Metre (the only mode the engine chip shows in).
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
      await page.reload();
      await page.locator('html[data-laolao-mode="metre"]').waitFor({ state: "attached" });
      await page
        .getByText("在引擎菜单里选 Codex，模型列表最底下可以改用本机网关。", { exact: true })
        .first()
        .waitFor({ timeout: 30_000 });

      const missing = BLOCKED.filter((file) => !blocked.has(file));
      if (missing.length) {
        throw new Error(`legacy injection not requested/blocked: ${missing.join(", ")}`);
      }
      const native = await page.evaluate(
        () => typeof globalThis.Pinkie?.metreEngineUpstream?.dispose === "function",
      );
      if (!native) {
        throw new Error("Pinkie.metreEngineUpstream is not the cle-core bridge");
      }

      const chip = page.locator(".agent-chat__composer-controls > .pk-eng-chip").first();
      await chip.waitFor({ timeout: 30_000 });
      await chip.click();
      const menu = page.locator(".pk-eng-menu");
      await menu
        .locator(".pk-eng-menu__item")
        .filter({ has: page.locator(".pk-eng-menu__name", { hasText: new RegExp(`^${engine}$`) }) })
        .first()
        .click({ timeout: 30_000 });
      const upstream = menu.locator(".pk-eng-menu__item--upstream");
      await upstream.first().waitFor({ timeout: 30_000 });
      await upstream.filter({ hasText: expectNote }).first().waitFor();
      const count = await upstream.count();
      if (count !== 1) {
        throw new Error(`expected one upstream row, got ${count}`);
      }
      await page.waitForTimeout(300);
    },
  });
}

await shoot("k6-metre-engine-upstream-switch", "Codex", "改用本机网关");
await shoot("k6-metre-engine-upstream-disabled", "Cursor", "用不了：");
