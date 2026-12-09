// K6 PR screenshots: Metre brand overlay.
//
// Run with:
//   SHOTS_MODE=pinkie node --import tsx tools/pr-shots/k6-metre-brand.mjs --out shots
//
// K6 wires the native replacement for Pinkie's `laolao-metre-brand.js` +
// `laolao-metre-brand.css` injection into cle-core:
//   - ui/src/lib/metre-brand/metre-brand-boot.ts
//   - ui/src/styles/metre-brand.css
//
// `page.route` stubs ONLY `**/laolao-metre-brand.js*` (200, empty
// `text/javascript`) and `**/laolao-metre-brand.css*` (200, empty `text/css`),
// so whatever renders the brand overlay comes from cle-core itself. No other
// injection is blocked.

import { captureShots } from "./lib.mjs";

if (process.env.SHOTS_MODE !== "pinkie") {
  console.error("k6-metre-brand: SHOTS_MODE=pinkie is required.");
  process.exit(1);
}

const BRAND_KEY = "__pinkieMetreBrand";

let interceptedJs = 0;
let interceptedCss = 0;

const scenario = {
  assistantName: "Pinkie",
  sessionKey: "main",
  historyMessages: [],
  methodResponses: {
    "skills.status": { skills: [] },
    "pinkie.session.lineage": { sessions: [] },
    "pinkie.session.title.metadata": { titles: {} },
    "exec.approval.list": { approvals: [] },
    "plugin.approval.list": { approvals: [] },
  },
};

async function prepare({ page }) {
  interceptedJs = 0;
  interceptedCss = 0;
  await page.route("**/laolao-metre-brand.js*", async (route) => {
    interceptedJs += 1;
    await route.fulfill({ status: 200, contentType: "text/javascript", body: "" });
  });
  await page.route("**/laolao-metre-brand.css*", async (route) => {
    interceptedCss += 1;
    await route.fulfill({ status: 200, contentType: "text/css", body: "" });
  });
}

async function setup({ page }) {
  await page.waitForSelector("#laolao-session-manager", { timeout: 30_000 });
  await page.waitForSelector("#laolao-splash", { state: "hidden", timeout: 30_000 });

  await page.evaluate(() => {
    document.documentElement.setAttribute("data-laolao-mode", "metre");
  });

  await page.waitForFunction((key) => Boolean(window[key]), BRAND_KEY, { timeout: 15_000 });

  const api = await page.evaluate((key) => {
    const brand = window[key];
    const markIsFunction = typeof brand.mark === "function";
    const markHasSvg = markIsFunction ? String(brand.mark()).includes("<svg") : false;
    const openIsFunction = typeof brand.open === "function";
    const closeIsFunction = typeof brand.close === "function";
    const opened = openIsFunction ? brand.open() : false;
    return {
      markIsFunction,
      markHasSvg,
      openIsFunction,
      closeIsFunction,
      opened,
      isOpen: brand.isOpen,
    };
  }, BRAND_KEY);

  if (!api.markIsFunction) {
    throw new Error("k6-metre-brand: api.mark is not a function");
  }
  if (!api.markHasSvg) {
    throw new Error("k6-metre-brand: api.mark() did not return an <svg> mark");
  }
  if (!api.openIsFunction || !api.closeIsFunction) {
    throw new Error("k6-metre-brand: api.open / api.close are not functions");
  }
  if (api.opened !== true) {
    throw new Error(`k6-metre-brand: api.open() returned ${String(api.opened)}, expected true`);
  }
  if (api.isOpen !== true) {
    throw new Error(`k6-metre-brand: api.isOpen is ${String(api.isOpen)}, expected true`);
  }

  // Leave the overlay open so the screenshot shows the native brand overlay.
  await page.waitForSelector(".pk-metre-brand", { state: "visible", timeout: 10_000 });

  const hasBundledRules = await page.evaluate(() => {
    const walk = (rules) => {
      for (const rule of Array.from(rules)) {
        if (
          typeof rule.selectorText === "string" &&
          rule.selectorText.includes(".pk-metre-brand")
        ) {
          return true;
        }
        if (rule.cssRules && walk(rule.cssRules)) {
          return true;
        }
      }
      return false;
    };
    for (const sheet of Array.from(document.styleSheets)) {
      if (sheet.href && sheet.href.includes("laolao-metre-brand.css")) {
        continue;
      }
      let rules;
      try {
        rules = sheet.cssRules;
      } catch {
        continue;
      }
      if (rules && walk(rules)) {
        return true;
      }
    }
    return false;
  });
  if (!hasBundledRules) {
    throw new Error("k6-metre-brand: cle-core stylesheet has no .pk-metre-brand rules");
  }

  if (interceptedJs < 1) {
    throw new Error("k6-metre-brand: laolao-metre-brand.js was never requested/intercepted");
  }
  if (interceptedCss < 1) {
    throw new Error("k6-metre-brand: laolao-metre-brand.css was never requested/intercepted");
  }
}

await captureShots({ name: "k6-metre-brand", route: "chat", scenario, prepare, setup });
