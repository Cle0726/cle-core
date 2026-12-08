// K6 motion-preference (laolao-motion-preference.js): prefers-reduced-motion is
// answered from the app setting (设置 → 减少动效, `pinkie.motion.reduce.v1`),
// not the OS flag. Two runs, day / night, with the browser's OS flag set to
// reduce (captureShots' default):
//   k6-motion-preference-full    setting off -> full effects despite the OS flag
//   k6-motion-preference-reduce  setting on  -> html[data-pinkie-reduce-motion]
// Run with:
//   node --import tsx tools/pr-shots/k6-motion-preference.mjs --out shots
//
// Blocked in Pinkie mode: laolao-motion-preference.js (the injection this PR
// migrates) is answered with an empty 200, so the page runs only the native
// boot -- with the legacy script present the native boot stands down.
// captureShots runs `setup` after the first navigation, so the route and the
// setting are installed there and the page reloaded.
//
// The boot draws nothing of its own; each run asserts in the real browser that
// the native bridge is the one installed, that matchMedia and every same-origin
// CSS @media rule follow the setting, and that the attribute matches.
import { captureShots } from "./lib.mjs";

const BLOCKED = /\/laolao-motion-preference\.js(?:\?|$)/;
const KEY = "pinkie.motion.reduce.v1";
const LEGACY_KEY = "__pinkieMotion";

const now = Date.now();
const sessionKey = "agent:project:dashboard:current";
const scenario = {
  assistantName: "Pinkie",
  sessionKey,
  models: [{ provider: "openai", id: "gpt-5.5", name: "GPT-5.5" }],
  historyMessages: [
    {
      role: "user",
      content: [{ type: "text", text: "帮我整理一下这周的进度。" }],
      timestamp: now - 4000,
    },
    {
      role: "assistant",
      model: "gpt-5.5",
      provider: "openai",
      content: [{ type: "text", text: "好的，这周完成了三项，还剩两项在做。" }],
      stopReason: "stop",
      timestamp: now - 2000,
    },
  ],
  methodResponses: {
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
          lastMessagePreview: "这周完成了三项",
          updatedAt: now,
        },
      ],
    },
  },
};

function setupWith(reduce) {
  return async ({ page }) => {
    await page.route(BLOCKED, (route) =>
      route.fulfill({ status: 200, contentType: "text/javascript", body: "" }),
    );
    await page.addInitScript(({ key, value }) => localStorage.setItem(key, value), {
      key: KEY,
      value: reduce ? "1" : "0",
    });
    await page.reload();
    await page
      .getByText("好的，这周完成了三项，还剩两项在做。", { exact: true })
      .waitFor({ timeout: 30_000 });
    const state = await page.evaluate((legacyKey) => {
      const bridge = window[legacyKey];
      let raw = 0;
      let rewritten = 0;
      const walk = (rules) => {
        for (const rule of rules) {
          if (rule instanceof CSSMediaRule) {
            const text = rule.media.mediaText;
            if (/prefers-reduced-motion/i.test(text)) {
              raw += 1;
            }
            if (/\(min-width: 0px\)|\(max-width: 0\.001px\)/.test(text)) {
              rewritten += 1;
            }
          }
          if (rule.cssRules) {
            walk(rule.cssRules);
          }
        }
      };
      for (const sheet of document.styleSheets) {
        try {
          walk(sheet.cssRules);
        } catch {
          // cross-origin
        }
      }
      return {
        native: Boolean(bridge) && window.Pinkie?.motionPreference === bridge,
        reduce: bridge?.reduce,
        attribute: document.documentElement.hasAttribute("data-pinkie-reduce-motion"),
        matches: matchMedia("(prefers-reduced-motion: reduce)").matches,
        raw,
        rewritten,
      };
    }, LEGACY_KEY);
    const ok =
      state.native &&
      state.reduce === reduce &&
      state.attribute === reduce &&
      state.matches === reduce &&
      state.raw === 0 &&
      state.rewritten > 0;
    if (!ok) {
      throw new Error(`motion preference not applied natively: ${JSON.stringify(state)}`);
    }
  };
}

await captureShots({
  name: "k6-motion-preference-full",
  route: "chat",
  scenario,
  widths: [1440],
  setup: setupWith(false),
});

await captureShots({
  name: "k6-motion-preference-reduce",
  route: "chat",
  scenario,
  widths: [1440],
  setup: setupWith(true),
});
