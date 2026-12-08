// K6 PR screenshots: Metre contrast wiring (M5-1).
//
// Run with:
//   node --import tsx tools/pr-shots/k6-metre-contrast.mjs --out shots
//
// K6 moves the Pinkie `laolao-metre-contrast.css` injection into cle-core:
// the rules now live in `ui/src/styles/metre-contrast.css`, imported from
// `ui/src/styles.css`, so they ship inside the bundled Control UI CSS.
//
// `page.route` stubs ONLY `**/laolao-metre-contrast.css*` with an empty
// 200 `text/css` response, so whatever the screenshot shows comes from
// cle-core's own bundle. No `.js` is stubbed and no other injection is
// blocked.

import { captureShots } from "./lib.mjs";

if ((process.env.SHOTS_MODE || "pinkie") !== "pinkie") {
  throw new Error("k6-metre-contrast.mjs needs SHOTS_MODE=pinkie");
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

const MUTED_VALUES = ["#5e5a53", "#ada9a0"];

let interceptedCss = 0;

async function prepare({ page }) {
  interceptedCss = 0;
  await page.route("**/laolao-metre-contrast.css*", async (route) => {
    interceptedCss += 1;
    await route.fulfill({ status: 200, contentType: "text/css", body: "" });
  });
}

async function setup({ page, theme }) {
  await page.waitForSelector("#laolao-session-manager", { timeout: 30_000 });
  await page.waitForSelector("#laolao-splash", { state: "hidden", timeout: 30_000 });

  await page.evaluate(() => {
    document.documentElement.setAttribute("data-laolao-mode", "metre");
  });

  // Older Playwright builds reject the `contrast` option; the stylesheet
  // assertions below do not depend on it.
  let contrastEmulated = true;
  await page
    .emulateMedia({ colorScheme: theme === "dark" ? "dark" : "light", contrast: "more" })
    .catch(() => {
      contrastEmulated = false;
    });
  if (!contrastEmulated) {
    await page.emulateMedia({ colorScheme: theme === "dark" ? "dark" : "light" });
  }

  const report = await page.evaluate((mutedValues) => {
    const METRE_ATTR = '[data-laolao-mode="metre"]';
    let contrastRule = false;
    let darkInkRule = false;

    const walk = (rules, ancestorMedia) => {
      for (const rule of Array.from(rules)) {
        if (typeof CSSMediaRule !== "undefined" && rule instanceof CSSMediaRule) {
          const mediaText = rule.media.mediaText.toLowerCase();
          const text = rule.cssText.toLowerCase();
          if (
            mediaText.includes("prefers-contrast") &&
            text.includes("--metre-muted") &&
            mutedValues.some((value) => text.includes(value)) &&
            text.includes(`html${METRE_ATTR}`)
          ) {
            contrastRule = true;
          }
          walk(rule.cssRules, `${ancestorMedia} ${mediaText}`);
          continue;
        }
        if (rule.cssRules) {
          walk(rule.cssRules, ancestorMedia);
        }
        if (typeof CSSStyleRule !== "undefined" && rule instanceof CSSStyleRule) {
          const selector = rule.selectorText.toLowerCase();
          if (
            selector.includes(METRE_ATTR) &&
            rule.style.getPropertyValue("--sb-ink").trim() !== "" &&
            (selector.includes("dark") || ancestorMedia.includes("dark"))
          ) {
            darkInkRule = true;
          }
        }
      }
    };

    for (const sheet of Array.from(document.styleSheets)) {
      if (sheet.href && sheet.href.includes("laolao-metre-contrast.css")) {
        continue;
      }
      let rules;
      try {
        rules = sheet.cssRules;
      } catch {
        continue;
      }
      walk(rules, "");
    }

    const rootStyle = getComputedStyle(document.documentElement);
    return {
      contrastRule,
      darkInkRule,
      contrastMatches: window.matchMedia("(prefers-contrast: more)").matches,
      sbInk: rootStyle.getPropertyValue("--sb-ink").trim(),
      metreMuted: rootStyle.getPropertyValue("--metre-muted").trim().toLowerCase(),
    };
  }, MUTED_VALUES);

  if (!report.contrastRule) {
    throw new Error(
      'bundled CSS is missing the prefers-contrast rule for html[data-laolao-mode="metre"] --metre-muted',
    );
  }
  if (!report.darkInkRule) {
    throw new Error("bundled CSS is missing the dark Metre --sb-ink rule");
  }
  if (interceptedCss < 1) {
    throw new Error(`expected laolao-metre-contrast.css to be intercepted, got ${interceptedCss}`);
  }
  if (theme === "dark" && report.sbInk === "") {
    throw new Error("computed --sb-ink is empty in dark Metre mode");
  }
  if (contrastEmulated && report.contrastMatches && !MUTED_VALUES.includes(report.metreMuted)) {
    throw new Error(
      `unexpected computed --metre-muted under prefers-contrast: "${report.metreMuted}"`,
    );
  }

  console.log(
    `[k6-metre-contrast] theme=${theme} interceptedCss=${interceptedCss} ` +
      `contrast=${contrastEmulated && report.contrastMatches ? "more" : "n/a"} ` +
      `--sb-ink=${report.sbInk || "(unset)"} --metre-muted=${report.metreMuted || "(unset)"}`,
  );
}

await captureShots({
  name: "k6-metre-contrast",
  route: "chat",
  scenario,
  prepare,
  setup,
});
