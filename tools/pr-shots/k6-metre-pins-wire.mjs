// K6: Metre 置顶消息 on the Control UI (window.Pinkie.metre.pins), ported from
// laolao-metre-pins.js and now installed from main.ts via metre-pins-boot.ts.
// (k6-metre-pins.mjs is the earlier apps/metre-web gallery shot from #457.)
//
// Pinkie mode, booted straight into Metre with an agent:metre session. The
// script pins the reply from its footer「置顶」key, then expands the
// 「已置顶 1 条」bar at the top of the thread and shoots it.
//
// Legacy injection blocked (17:32 rule): every request for
//   laolao-metre-pins.js
// is answered with an empty 200, so the key and the bar in the shot are drawn
// by the cle-core module. The script fails unless the file was requested and
// blocked, and unless Pinkie.metre.pins = { paint, stableId } is present (only
// cle-core can have published it once the injection is blocked).
import { captureShots } from "./lib.mjs";

const now = Date.now();
const sessionKey = "agent:metre:dashboard:current";
const BLOCKED_RE = /\/laolao-metre-pins\.js(?:\?|$)/;
const REPLY = "单测全过了，覆盖率和上次一样。";

const scenario = {
  assistantName: "Pinkie",
  sessionKey,
  models: [{ provider: "openai", id: "gpt-5.5", name: "GPT-5.5" }],
  historyMessages: [
    {
      role: "user",
      content: [{ type: "text", text: "跑一下单测。" }],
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
    // The mode switcher derives Metre from agent:metre:* keys, and metre-lock
    // would send a locked Metre back to chat.
    "pinkie.guard.metreStatus": { locked: false, required: false, unlocked: true },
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
          agentId: "metre",
          kind: "direct",
          label: "单测",
          displayName: "单测",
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
  name: "k6-metre-pins-wire",
  route: "chat",
  scenario,
  async setup({ page }) {
    let blocked = 0;
    await page.route(BLOCKED_RE, (route) => {
      blocked += 1;
      return route.fulfill({ status: 200, contentType: "text/javascript", body: "" });
    });
    // captureShots seeds project mode; this init script runs after it, so the
    // next load boots straight into Metre (the only mode pins show in).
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

    if (blocked === 0) {
      throw new Error("legacy injection not requested/blocked: laolao-metre-pins.js");
    }
    const keys = await page.evaluate(() => {
      const pins = globalThis.Pinkie?.metre?.pins;
      return pins ? Object.keys(pins).toSorted().join(",") : "";
    });
    if (keys !== "paint,stableId") {
      throw new Error(`Pinkie.metre.pins was not published by the cle-core module: "${keys}"`);
    }

    const reply = page.locator(".chat-thread .chat-group.assistant").last();
    const pin = reply.locator(".chat-group-footer__meta > .pk-metre-pin");
    await pin.waitFor({ state: "attached", timeout: 30_000 });
    await reply.hover();
    await pin.click();
    await page
      .locator('.chat-group-footer__meta > .pk-metre-pin[aria-pressed="true"]')
      .waitFor({ state: "attached" });
    const toggle = page.locator(".chat-thread > .pk-metre-pins > .pk-metre-pins__toggle");
    await toggle.waitFor({ state: "visible", timeout: 30_000 });
    const label = (await toggle.textContent())?.trim();
    if (label !== "已置顶 1 条") {
      throw new Error(`unexpected pins bar label: ${label}`);
    }
    await toggle.click();
    await page
      .locator(".pk-metre-pins__item .pk-metre-pins__text")
      .filter({ hasText: REPLY })
      .waitFor({ state: "visible", timeout: 30_000 });
    // Keep the pinned reply's footer key in view next to the bar.
    await reply.hover();
    await page.waitForTimeout(300);
  },
});
