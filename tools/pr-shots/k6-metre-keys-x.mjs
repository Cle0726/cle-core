// K6 metre-keys: the drop-player x in the Metre engine menu stays a small icon at
// the end of the player row.
//
// Native `ui/src/styles/metre-keys.css` used to give `.pk-eng-menu__drop`
// position: relative (0,2,1), which beat the engine menu's position: absolute
// (0,1,0) and pushed the x back into flow as a full-width bordered block on a
// line of its own (cle-core#729 pr-shots run 48110609889).
//
// Blocked legacy injection: laolao-metre-keys.css (empty 200), so only the native
// metre-keys.css styles the keys. The engine menu itself is still drawn by the
// laolao-metre-engine.js/.css injection on main and is NOT blocked.
// Fails unless the legacy css was requested and blocked, the native tokens are
// live, and the x is absolutely positioned inside the player row's right end.
import { captureShots } from "./lib.mjs";

const now = Date.now();
const sessionKey = "agent:metre:keys-x:current";
const BLOCKED = /\/laolao-metre-keys\.css(?:\?|$)/;
const REPLY = "表单校验补好了。";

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
      content: [{ type: "text", text: REPLY }],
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
        {
          id: "p2",
          name: "大提琴手",
          engine: "codex",
          model: "gpt-5.5",
          level: "full-access",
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
          lastMessagePreview: REPLY,
          updatedAt: now,
        },
      ],
    },
  },
};

await captureShots({
  name: "k6-metre-keys-x",
  route: "chat",
  scenario,
  widths: [1440, 820],
  async setup({ page, theme }) {
    let blocked = 0;
    await page.route(BLOCKED, (route) => {
      blocked += 1;
      return route.fulfill({ status: 200, contentType: "text/css", body: "" });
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
    await page.getByText(REPLY, { exact: true }).first().waitFor({ timeout: 30_000 });

    if (!blocked) {
      throw new Error("legacy laolao-metre-keys.css was not requested/blocked");
    }
    // Only the native metre-keys.css can supply the key tokens now.
    const expectedWait = theme === "dark" ? "#d9a85c" : "#9a6b1f";
    await page.waitForFunction(
      (expected) =>
        getComputedStyle(document.documentElement)
          .getPropertyValue("--mk-wait")
          .trim()
          .toLowerCase() === expected,
      expectedWait,
      { timeout: 15_000 },
    );

    const chip = page.locator(
      ".chat-main .agent-chat__composer-controls > .pk-eng-chip:not(.pk-perm-chip)",
    );
    await chip.first().waitFor({ timeout: 30_000 });
    await chip.first().click();
    const menu = page.locator(".pk-eng-menu");
    await menu.getByText("小提琴手", { exact: true }).waitFor({ timeout: 30_000 });
    await menu.getByText("大提琴手", { exact: true }).waitFor();
    // let the menu settle before measuring
    await page.waitForTimeout(600);

    const players = await menu.locator(".pk-eng-menu__item--player").evaluateAll((items) =>
      items.map((item) => {
        const row = item.getBoundingClientRect();
        const drop = item.querySelector(".pk-eng-menu__drop");
        const box = drop?.getBoundingClientRect();
        return {
          name: item.querySelector(".pk-eng-menu__name")?.textContent ?? "",
          position: drop ? getComputedStyle(drop).position : null,
          row: { x: row.x, y: row.y, w: row.width, h: row.height },
          drop: box ? { x: box.x, y: box.y, w: box.width, h: box.height } : null,
        };
      }),
    );
    if (players.length !== 2) {
      throw new Error(`expected 2 player rows, found ${players.length}`);
    }
    const bad = players.filter(({ position, row, drop }) => {
      if (position !== "absolute" || !drop) {
        return true;
      }
      const inRow = drop.y >= row.y - 0.5 && drop.y + drop.h <= row.y + row.h + 0.5;
      const atEnd = row.x + row.w - (drop.x + drop.w) <= 16;
      return !inRow || !atEnd || drop.w > 48;
    });
    if (bad.length) {
      throw new Error(`drop x not a small icon at the player row's end: ${JSON.stringify(bad)}`);
    }
  },
});
