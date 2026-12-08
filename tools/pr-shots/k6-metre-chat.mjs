// K6 PR screenshot: Metre chat styles bundled into cle-core.
//
// Run with:
//   node --import tsx tools/pr-shots/k6-metre-chat.mjs --out shots
//
// K6 wires Super Pinkie's `laolao-metre-chat.css` injection into cle-core: the
// rules now live in `ui/src/styles/metre-chat.css`, imported from
// `ui/src/styles.css`, so they ship inside the bundled Control UI CSS.
//
// To prove the bundled copy is what renders, `page.route` stubs ONLY
// `**/laolao-metre-chat.css*` with an empty 200 `text/css` response. No `.js`
// is stubbed and no other injection is blocked.

import { captureShots } from "./lib.mjs";

if ((process.env.SHOTS_MODE || "pinkie") !== "pinkie") {
  throw new Error("k6-metre-chat.mjs needs SHOTS_MODE=pinkie");
}

let interceptedCss = 0;

const scenario = {
  assistantName: "Pinkie",
  sessionKey: "main",
  historyMessages: [],
  methodResponses: {
    "skills.status": { skills: [] },
    "pinkie.session.lineage": { sessionKey: "main", lineage: [] },
    "pinkie.session.title.metadata": { sessionKey: "main", title: null },
    "exec.approval.list": { approvals: [] },
    "plugin.approval.list": { approvals: [] },
  },
};

async function prepare({ page }) {
  interceptedCss = 0;
  await page.route("**/laolao-metre-chat.css*", async (route) => {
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
    const metreScope = /data-laolao-mode=["']?metre["']?/;
    const htmlMetreScope = /html\[data-laolao-mode=["']?metre["']?\]/;
    const result = { small: false, slashMenu: false, codeBlockHeader: false };
    const visit = (rules) => {
      for (const rule of rules) {
        const selector = typeof rule.selectorText === "string" ? rule.selectorText : "";
        if (selector && metreScope.test(selector)) {
          if (
            htmlMetreScope.test(selector) &&
            rule.style &&
            rule.style.getPropertyValue("--metre-chat-small").trim()
          ) {
            result.small = true;
          }
          if (selector.includes(".slash-menu")) {
            result.slashMenu = true;
          }
          if (selector.includes(".code-block-header")) {
            result.codeBlockHeader = true;
          }
        }
        if (rule.cssRules) {
          visit(rule.cssRules);
        }
      }
    };
    for (const sheet of document.styleSheets) {
      if (sheet.href && sheet.href.includes("laolao-metre-chat.css")) {
        continue;
      }
      let rules;
      try {
        rules = sheet.cssRules;
      } catch {
        continue;
      }
      visit(rules);
    }
    return result;
  });

  if (!found.small || !found.slashMenu || !found.codeBlockHeader) {
    throw new Error(`cle-core bundled CSS is missing Metre chat rules: ${JSON.stringify(found)}`);
  }

  const small = await page.evaluate(() =>
    getComputedStyle(document.documentElement).getPropertyValue("--metre-chat-small").trim(),
  );
  if (!small) {
    throw new Error("computed --metre-chat-small on <html> is empty");
  }

  if (interceptedCss < 1) {
    throw new Error(
      `expected laolao-metre-chat.css to be intercepted at least once, got ${interceptedCss}`,
    );
  }
}

await captureShots({ name: "k6-metre-chat", route: "chat", scenario, prepare, setup });
