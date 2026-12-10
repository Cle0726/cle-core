// K6 PR screenshots: native splash wiring.
//
// Run with:
//   node --import tsx tools/pr-shots/k6-splash.mjs --out shots
//
// K6 moves Pinkie's injected `laolao-splash.js` + `laolao-splash.css` into
// cle-core itself (`ui/src/lib/splash-recap/splash-boot.ts` +
// `ui/src/styles/boot/748-splash.css`). To prove the native code owns the splash, the
// page routes ONLY `**/laolao-splash.js*` -> 200 empty `text/javascript` and
// `**/laolao-splash.css*` -> 200 empty `text/css`. No other injection is
// blocked, so every other Pinkie script and stylesheet still loads normally.

import { captureShots } from "./lib.mjs";

if ((process.env.SHOTS_MODE || "pinkie") !== "pinkie") {
  throw new Error("k6-splash.mjs needs SHOTS_MODE=pinkie");
}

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

let interceptedJs = 0;
let interceptedCss = 0;

async function prepare({ page }) {
  interceptedJs = 0;
  interceptedCss = 0;

  await page.route("**/laolao-splash.js*", async (route) => {
    interceptedJs += 1;
    await route.fulfill({ status: 200, contentType: "text/javascript", body: "" });
  });
  await page.route("**/laolao-splash.css*", async (route) => {
    interceptedCss += 1;
    await route.fulfill({ status: 200, contentType: "text/css", body: "" });
  });

  // Init scripts run before HTML parsing, so `document.documentElement` is
  // still null here. Keep state on a Symbol key and observe `document` itself.
  await page.addInitScript(() => {
    const state = { native: false, cleared: false };
    window[Symbol.for("k6.splashState")] = state;
    const markNative = () => {
      const el = document.getElementById("laolao-splash");
      if (el?.dataset?.laolaoSplashNative === "1") {
        state.native = true;
      }
    };
    const mo = new MutationObserver(markNative);
    window.addEventListener("laolao:splash-cleared", () => {
      state.cleared = true;
      markNative();
      mo.disconnect();
    });
    mo.observe(document, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: ["data-laolao-splash-native"],
    });
  });
}

async function setup({ page }) {
  await page.waitForSelector("#laolao-session-manager", { timeout: 30_000 });
  await page.waitForSelector("#laolao-splash", { state: "hidden", timeout: 30_000 });
  await page.waitForFunction(() => window[Symbol.for("k6.splashState")]?.cleared === true, null, {
    timeout: 15_000,
  });

  const native = await page.evaluate(() => window[Symbol.for("k6.splashState")]?.native === true);
  if (!native) {
    throw new Error("expected native splash-boot to own #laolao-splash");
  }

  const wanted = [".laolao-splash", ".laolao-splash.is-leaving"];
  const missing = await page.evaluate((selectors) => {
    const found = new Set();
    const walk = (rules) => {
      for (const rule of Array.from(rules)) {
        if (typeof rule.selectorText === "string") {
          for (const part of rule.selectorText.split(",")) {
            found.add(part.trim());
          }
        }
        if (rule.cssRules) {
          walk(rule.cssRules);
        }
      }
    };
    for (const sheet of Array.from(document.styleSheets)) {
      try {
        walk(sheet.cssRules);
      } catch {
        // Cross-origin sheets are unreadable; cle-core's own CSS is same-origin.
      }
    }
    return selectors.filter((sel) => !found.has(sel));
  }, wanted);
  if (missing.length > 0) {
    throw new Error(`expected cle-core stylesheet rules: ${missing.join(", ")}`);
  }

  if (interceptedJs < 1) {
    throw new Error("expected laolao-splash.js request to be intercepted");
  }
  if (interceptedCss < 1) {
    throw new Error("expected laolao-splash.css request to be intercepted");
  }
}

await captureShots({ name: "k6-splash", route: "chat", scenario, prepare, setup });
