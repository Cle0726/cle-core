// PR screenshot script for the K6 model-setup migration (M6-3).
//
// Run with:
//   node --import tsx tools/pr-shots/k6-model-setup.mjs --out shots
//
// K6 migration (M6-3) moves Pinkie's injected `laolao-model-setup.js` +
// `laolao-model-setup.css` into cle-core itself
// (`ui/src/pages/config/model-setup-boot.ts` + `ui/src/styles/boot/742-model-setup.css`).
//
// To prove the native implementation renders on its own, `page.route` stubs
// ONLY `**/laolao-model-setup.js*` -> 200 empty `text/javascript` and
// `**/laolao-model-setup.css*` -> 200 empty `text/css`. No other injection is
// blocked, so the rest of Pinkie's shell renders exactly as it does in prod.
//
// Requires SHOTS_MODE=pinkie.

import { captureShots } from "./lib.mjs";

if ((process.env.SHOTS_MODE || "pinkie") !== "pinkie") {
  console.error("k6-model-setup: SHOTS_MODE=pinkie is required");
  process.exit(1);
}

const SETUP_KEY = "__pinkieModelSetup";

// True only when the element's box lies horizontally inside the viewport.
// isVisible() is not enough: an off-canvas sidebar still counts as visible.
async function isInViewport(page, locator) {
  if (!(await locator.isVisible().catch(() => false))) {
    return false;
  }
  const box = await locator.boundingBox().catch(() => null);
  const viewport = page.viewportSize();
  return Boolean(
    box && viewport && box.width > 0 && box.x >= 0 && box.x + box.width <= viewport.width,
  );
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
    "pinkie.modelSetup.list": {
      needsSetup: false,
      presets: [{ id: "openai", label: "OpenAI", region: "global" }],
      providers: [
        {
          id: "openai-main",
          label: "OpenAI",
          presetId: "openai",
          enabled: true,
          keyLast4: "9876",
          models: [
            {
              id: "gpt-5.5",
              name: "GPT-5.5",
              vision: true,
              reasoning: true,
              contextWindow: 128000,
            },
          ],
        },
      ],
    },
  },
};

let interceptedJs = 0;
let interceptedCss = 0;

async function prepare({ page }) {
  interceptedJs = 0;
  interceptedCss = 0;
  await page.route("**/laolao-model-setup.js*", async (route) => {
    interceptedJs += 1;
    await route.fulfill({ status: 200, contentType: "text/javascript", body: "" });
  });
  await page.route("**/laolao-model-setup.css*", async (route) => {
    interceptedCss += 1;
    await route.fulfill({ status: 200, contentType: "text/css", body: "" });
  });
}

async function setup({ page }) {
  await page.waitForSelector("#laolao-session-manager", { timeout: 30_000 });
  await page.waitForSelector("#laolao-splash", { state: "hidden", timeout: 30_000 });
  await page.waitForFunction(
    (setupKey) =>
      typeof window[setupKey]?.mount === "function" &&
      typeof window[setupKey]?.openSettings === "function",
    SETUP_KEY,
    { timeout: 15_000 },
  );

  // At width 820 the sidebar is collapsed off-canvas (translateX(-100%)):
  // Playwright still reports the gear as visible, but its box sits at x < 0,
  // so only click it when it is really inside the viewport.
  const gear = page.locator('a.sidebar-footer-icon[aria-label="设置"]').first();
  if (await isInViewport(page, gear)) {
    await gear.click();
  } else {
    const opened = await page.evaluate((setupKey) => {
      const api = window[setupKey];
      if (api && typeof api.openSettings === "function") {
        api.openSettings();
        return "api";
      }
      const link = document.querySelector('a.sidebar-footer-icon[aria-label="设置"]');
      if (link instanceof HTMLElement) {
        link.click();
        return "click";
      }
      return null;
    }, SETUP_KEY);
    if (!opened) {
      throw new Error("k6-model-setup: unable to open settings (no gear and no openSettings())");
    }
  }

  await page.waitForSelector("#laolao-user-settings:not([hidden])", { timeout: 15_000 });
  await page.waitForSelector("#pinkie-model-setup", { state: "visible", timeout: 15_000 });
  await page.waitForSelector("#pinkie-model-setup .pinkie-model-setup__provider", {
    timeout: 15_000,
  });

  const check = await page.evaluate((setupKey) => {
    const root = document.querySelector("#pinkie-model-setup");
    const hasProvider = Boolean(root && root.querySelector(".pinkie-model-setup__provider"));
    let hasListRule = false;
    for (const sheet of Array.from(document.styleSheets)) {
      if (sheet.href && sheet.href.includes("laolao-model-setup.css")) {
        continue;
      }
      let rules;
      try {
        rules = sheet.cssRules;
      } catch {
        continue;
      }
      for (const rule of Array.from(rules)) {
        if (rule.cssText && rule.cssText.includes(".pinkie-model-setup__list")) {
          hasListRule = true;
          break;
        }
      }
      if (hasListRule) {
        break;
      }
    }
    return {
      hasRoot: Boolean(root),
      hasProvider,
      native:
        typeof window[setupKey]?.mount === "function" &&
        typeof window[setupKey]?.openSettings === "function",
      hasListRule,
    };
  }, SETUP_KEY);

  if (!check.hasRoot || !check.hasProvider) {
    throw new Error(
      `k6-model-setup: #pinkie-model-setup missing provider rows (${JSON.stringify(check)})`,
    );
  }
  if (!check.native) {
    throw new Error(`k6-model-setup: window.${SETUP_KEY}.mount/openSettings missing`);
  }
  if (!check.hasListRule) {
    throw new Error("k6-model-setup: bundled stylesheet lacks .pinkie-model-setup__list rules");
  }

  const panel = page.locator("#pinkie-model-setup");
  await panel.scrollIntoViewIfNeeded();

  // The shot must show the panel itself: inside the viewport and not covered
  // (e.g. by the collapsed sidebar or its backdrop at 820).
  if (!(await isInViewport(page, panel))) {
    throw new Error(
      `k6-model-setup: #pinkie-model-setup outside viewport (${JSON.stringify(await panel.boundingBox())})`,
    );
  }
  const blocker = await panel.evaluate((el) => {
    const rect = el.getBoundingClientRect();
    const top = Math.max(rect.top, 0);
    const bottom = Math.min(rect.bottom, window.innerHeight);
    const hit = document.elementFromPoint(rect.left + rect.width / 2, (top + bottom) / 2);
    if (hit && el.contains(hit)) {
      return null;
    }
    return hit ? `${hit.tagName.toLowerCase()}#${hit.id}.${hit.className}` : "nothing";
  });
  if (blocker) {
    throw new Error(`k6-model-setup: #pinkie-model-setup is covered by ${blocker}`);
  }

  if (interceptedJs < 1) {
    throw new Error(
      `k6-model-setup: laolao-model-setup.js was not intercepted (count=${interceptedJs})`,
    );
  }
  if (interceptedCss < 1) {
    throw new Error(
      `k6-model-setup: laolao-model-setup.css was not intercepted (count=${interceptedCss})`,
    );
  }
}

await captureShots({ name: "k6-model-setup", route: "chat", scenario, prepare, setup });
