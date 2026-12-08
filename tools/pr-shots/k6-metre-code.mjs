// K6 PR screenshots: Metre code blocks bundled into cle-core.
//
// Run with:
//   node --import tsx tools/pr-shots/k6-metre-code.mjs --out shots
//
// K6 wires `laolao-metre-code.css` into cle-core: the stylesheet now lives at
// `ui/src/styles/metre-code.css` and is imported from `ui/src/styles.css`, so
// the Control UI bundle carries the Metre code-block and diff-line rules on its
// own.
//
// To prove the bundled copy is what renders, `page.route` stubs ONLY
// `**/laolao-metre-code.css*` with an empty 200 `text/css` response. No `.js`
// is stubbed and no other Pinkie injection is blocked.

import { captureShots } from "./lib.mjs";

if ((process.env.SHOTS_MODE || "pinkie") !== "pinkie") {
  throw new Error("k6-metre-code.mjs needs SHOTS_MODE=pinkie");
}

let interceptedCss = 0;

const scenario = {
  assistantName: "Pinkie",
  sessionKey: "main",
  historyMessages: [],
  methodResponses: {
    "skills.status": { skills: [] },
    "pinkie.session.lineage": { lineage: [] },
    "pinkie.session.title.metadata": { titles: {} },
    "exec.approval.list": { approvals: [] },
    "plugin.approval.list": { approvals: [] },
  },
};

async function prepare({ page }) {
  interceptedCss = 0;
  await page.route("**/laolao-metre-code.css*", async (route) => {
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

  const found = await page.evaluate(() => {
    const result = { codeBlock: false, diffLine: false };
    const visit = (rules) => {
      for (const rule of Array.from(rules)) {
        const selector = rule.selectorText || "";
        if (selector.includes('data-laolao-mode="metre"')) {
          if (selector.includes(".cm-code-block")) {
            result.codeBlock = true;
          }
          if (selector.includes("code.language-diff") && selector.includes(".hljs-addition")) {
            result.diffLine = true;
          }
        }
        if (rule.cssRules) {
          visit(rule.cssRules);
        }
      }
    };
    for (const sheet of Array.from(document.styleSheets)) {
      if (sheet.href && sheet.href.includes("laolao-metre-code.css")) {
        continue;
      }
      let rules;
      try {
        rules = sheet.cssRules;
      } catch {
        continue;
      }
      if (rules) {
        visit(rules);
      }
    }
    return result;
  });

  if (!found.codeBlock) {
    throw new Error(
      'cle-core bundled CSS is missing the Metre code-block rule ([data-laolao-mode="metre"] .cm-code-block)',
    );
  }
  if (!found.diffLine) {
    throw new Error(
      'cle-core bundled CSS is missing the Metre diff line rule ([data-laolao-mode="metre"] code.language-diff .hljs-addition)',
    );
  }
  if (interceptedCss < 1) {
    throw new Error(
      `expected laolao-metre-code.css to be intercepted at least once, got ${interceptedCss}`,
    );
  }
}

await captureShots({ name: "k6-metre-code", route: "chat", scenario, prepare, setup });
