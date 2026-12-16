// K6-18 rest (laolao-rest.js): 打盹和自动减负 now run from the native boot
// (ui/src/lib/rest-boot.ts). Two runs, day / night, 1440:
//   k6-rest-awake    just loaded: html has neither data-pinkie-away nor -rest
//   k6-rest-dozing   5 idle minutes and 30s after the last run: away + rest,
//                    infinite animations paused (nothing else changes on screen)
// Run with:
//   node --import tsx tools/pr-shots/k6-rest.mjs --out shots
//
// Blocked in Pinkie mode: laolao-rest.js (the injection this PR migrates) is
// answered with an empty 200, so the page runs only the native boot -- with
// the legacy script present the native boot stands down. captureShots runs
// `setup` after the first navigation, so the route is installed there and the
// page reloaded.
//
// Each run asserts in the real browser that __pinkieRest is the native bridge
// (same object as Pinkie.rest); the dozing run moves the debug clock, checks the
// attributes and the pinkie:rest-change event, then proves one key press wakes
// it before dozing it again for the picture.
/* oxlint-disable no-underscore-dangle -- drives the debug hooks (_clock / _evaluate) kept on __pinkieRest */
import { captureShots } from "./lib.mjs";

const BLOCKED = /\/laolao-rest\.js(?:\?|$)/;
const LEGACY_KEY = "__pinkieRest";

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

async function loadNative(page) {
  await page.route(BLOCKED, (route) =>
    route.fulfill({ status: 200, contentType: "text/javascript", body: "" }),
  );
  await page.reload();
  await page
    .getByText("好的，这周完成了三项，还剩两项在做。", { exact: true })
    .waitFor({ timeout: 30_000 });
  // The splash / mode transition never dozes; wait until it is gone.
  await page.waitForFunction(
    () =>
      !document.getElementById("laolao-splash") &&
      !document.documentElement.hasAttribute("data-laolao-mode-pending"),
    undefined,
    { timeout: 30_000 },
  );
}

function readState(page) {
  return page.evaluate((legacyKey) => {
    const bridge = window[legacyKey];
    const root = document.documentElement;
    return {
      native: Boolean(bridge) && window.Pinkie?.rest === bridge,
      away: bridge?.away,
      rest: bridge?.rest,
      awayAttr: root.hasAttribute("data-pinkie-away"),
      restAttr: root.hasAttribute("data-pinkie-rest"),
    };
  }, LEGACY_KEY);
}

function doze(page) {
  return page.evaluate((legacyKey) => {
    const bridge = window[legacyKey];
    const events = [];
    const onChange = (event) => events.push(event.detail);
    window.addEventListener("pinkie:rest-change", onChange);
    bridge._clock.idleFor = 300_000;
    bridge._clock.runEndedFor = 30_000;
    bridge._evaluate();
    window.removeEventListener("pinkie:rest-change", onChange);
    return events;
  }, LEGACY_KEY);
}

function fail(label, state) {
  throw new Error(`${label}: ${JSON.stringify(state)}`);
}

await captureShots({
  name: "k6-rest-awake",
  route: "chat",
  scenario,
  widths: [1440],
  async setup({ page }) {
    await loadNative(page);
    const state = await readState(page);
    if (!state.native || state.away || state.rest || state.awayAttr || state.restAttr) {
      fail("rest bridge not native or dozing on load", state);
    }
  },
});

await captureShots({
  name: "k6-rest-dozing",
  route: "chat",
  scenario,
  widths: [1440],
  async setup({ page }) {
    await loadNative(page);
    const events = await doze(page);
    const dozing = await readState(page);
    if (
      !dozing.native ||
      !dozing.away ||
      !dozing.rest ||
      !dozing.awayAttr ||
      !dozing.restAttr ||
      JSON.stringify(events) !== JSON.stringify([{ away: true, rest: true }])
    ) {
      fail("did not doze natively", { dozing, events });
    }
    await page.keyboard.press("Shift");
    const woken = await readState(page);
    if (woken.away || woken.rest || woken.awayAttr || woken.restAttr) {
      fail("a key press did not wake it", woken);
    }
    await doze(page);
  },
});
