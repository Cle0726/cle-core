// K6 PR screenshot: desensitize toolbar button + popover.
//
// Run with:
//   node --import tsx tools/pr-shots/k6-desensitize.mjs --out shots
//
// Covers the K6 wiring for `laolao-desensitize.js`, now ported into the
// Control UI as `ui/src/lib/desensitize/desensitize-boot.ts`. The legacy
// injected script is stubbed so the shot proves the built-in module mounts
// the button, popover and `#laolao-desensitize-css` style tag on its own.
//
// `page.route` stubs ONLY `**/laolao-desensitize.js*` -> 200 empty
// `text/javascript`. No `.css` is stubbed and no other injection is blocked.

import { captureShots } from "./lib.mjs";

if ((process.env.SHOTS_MODE || "pinkie") !== "pinkie") {
  throw new Error("k6-desensitize.mjs needs SHOTS_MODE=pinkie");
}

const GUARD_KEY = "__pinkieDesensitizeMini";

let interceptedJs = 0;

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

async function prepare({ page }) {
  interceptedJs = 0;
  await page.route("**/laolao-desensitize.js*", async (route) => {
    interceptedJs += 1;
    await route.fulfill({ status: 200, contentType: "text/javascript", body: "" });
  });
}

async function setup({ page }) {
  await page.waitForSelector("#laolao-session-manager", { timeout: 30_000 });
  await page.waitForSelector("#laolao-splash", { state: "hidden", timeout: 30_000 });
  await page.waitForFunction((key) => Boolean(window[key]), GUARD_KEY, { timeout: 15_000 });

  await page.evaluate(() => {
    document.documentElement.setAttribute("data-laolao-mode", "unrestricted");
    window.dispatchEvent(
      new CustomEvent("laolao:modechange", { detail: { mode: "unrestricted" } }),
    );
  });

  await page.waitForSelector(".laolao-desensitize-btn", { state: "visible", timeout: 15_000 });
  await page.click(".laolao-desensitize-btn");
  await page.waitForSelector("#laolao-desensitize-pop", { state: "visible", timeout: 10_000 });

  const cssMounted = await page.evaluate(() => {
    const el = document.getElementById("laolao-desensitize-css");
    return Boolean(el) && el.tagName === "STYLE";
  });
  if (!cssMounted) {
    throw new Error("#laolao-desensitize-css style tag is not mounted");
  }
  if (interceptedJs < 1) {
    throw new Error(
      `expected laolao-desensitize.js to be intercepted at least once, got ${interceptedJs}`,
    );
  }
}

await captureShots({ name: "k6-desensitize", route: "chat", scenario, prepare, setup });
