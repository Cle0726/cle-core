// K6 PR screenshots: splash-fx wiring.
//
// Run with:
//   node --import tsx tools/pr-shots/k6-splash-fx.mjs --out shots
//
// Covers the K6 wiring of the legacy `laolao-splash-fx.js` injection, now
// booted natively from `ui/src/lib/splash-recap/splash-fx-boot.ts`.
//
// `page.route` stubs ONLY `**/laolao-splash-fx.js*` -> 200 empty
// `text/javascript` (there is no `.css` for splash-fx; no other injection is
// blocked), so `window.PinkieSplashFx` must come from the native boot path.

import { captureShots } from "./lib.mjs";

if ((process.env.SHOTS_MODE || "pinkie") !== "pinkie") {
  throw new Error("k6-splash-fx.mjs needs SHOTS_MODE=pinkie");
}

const TEST_KEY = "_test";

const scenario = {
  assistantName: "Pinkie",
  sessionKey: "main",
  historyMessages: [],
  methodResponses: {
    "skills.status": {
      workspaceDir: "/mock/workspace",
      managedSkillsDir: "/mock/skills",
      skills: [],
    },
    "pinkie.session.lineage": { children: {}, states: {}, away: {} },
    "pinkie.session.title.metadata": { rows: {} },
    "exec.approval.list": { approvals: [] },
    "plugin.approval.list": { approvals: [] },
  },
};

let intercepted = 0;

async function prepare({ page }) {
  await page.route("**/laolao-splash-fx.js*", async (route) => {
    intercepted += 1;
    await route.fulfill({ status: 200, contentType: "text/javascript", body: "" });
  });
}

function assert(condition, message) {
  if (!condition) {
    throw new Error(message);
  }
}

async function setup({ page }) {
  await page.waitForSelector("#laolao-session-manager", { timeout: 30_000 });
  await page.waitForSelector("#laolao-splash", { state: "hidden", timeout: 30_000 });
  await page.waitForFunction(() => typeof window.PinkieSplashFx === "object", null, {
    timeout: 15_000,
  });

  const result = await page.evaluate((key) => {
    const api = window.PinkieSplashFx;
    const urls = typeof api.assetUrls === "function" ? api.assetUrls() : {};
    const timings = api[key]?.timings;
    return {
      supported: typeof api.supported === "function",
      play: typeof api.play === "function",
      assetUrls: typeof api.assetUrls === "function",
      image: typeof urls?.image === "string" && urls.image.includes("laolao-splash.png"),
      plateSoft:
        typeof urls?.plateSoft === "string" &&
        urls.plateSoft.includes("laolao-splash-plate-soft.png"),
      opening: timings?.OPENING === 1250,
      hole: timings?.HOLE === 560,
      playEmpty: typeof api.play === "function" && api.play({}) === null,
    };
  }, TEST_KEY);

  assert(result.supported, "expected PinkieSplashFx.supported to be a function");
  assert(result.play, "expected PinkieSplashFx.play to be a function");
  assert(result.assetUrls, "expected PinkieSplashFx.assetUrls to be a function");
  assert(result.image, "expected assetUrls().image to include laolao-splash.png");
  assert(
    result.plateSoft,
    "expected assetUrls().plateSoft to include laolao-splash-plate-soft.png",
  );
  assert(result.opening, "expected timings.OPENING === 1250");
  assert(result.hole, "expected timings.HOLE === 560");
  assert(result.playEmpty, "expected play({}) to return null");
  assert(intercepted >= 1, "expected legacy laolao-splash-fx.js request to be intercepted");
}

await captureShots({ name: "k6-splash-fx", route: "chat", scenario, prepare, setup });
