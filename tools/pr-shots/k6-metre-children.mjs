// K6 wiring (M5-2) PR screenshot: laolao-metre-children.css.
//
// Run with:
//   node --import tsx tools/pr-shots/k6-metre-children.mjs --out shots
//
// cle-core now ships the Metre child-session indentation rules itself
// (`ui/src/styles/metre-children.css`, imported in `ui/src/styles.css`).
// To prove the bundled CSS alone is enough, `page.route` stubs ONLY
// `**/laolao-metre-children.css*` with an empty 200 `text/css` response.
// No `.js` is stubbed and no other injection is blocked.

import { captureShots } from "./lib.mjs";

if ((process.env.SHOTS_MODE || "pinkie") !== "pinkie") {
  throw new Error("k6-metre-children.mjs needs SHOTS_MODE=pinkie");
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

let interceptedCss = 0;

await captureShots({
  name: "k6-metre-children",
  route: "chat",
  scenario,
  async prepare({ page }) {
    interceptedCss = 0;
    await page.route("**/laolao-metre-children.css*", async (route) => {
      interceptedCss += 1;
      await route.fulfill({ status: 200, contentType: "text/css", body: "" });
    });
  },
  async setup({ page }) {
    await page.waitForSelector("#laolao-session-manager", { timeout: 30_000 });
    await page.waitForSelector("#laolao-splash", { state: "hidden", timeout: 30_000 });

    await page.evaluate(() => {
      document.documentElement.setAttribute("data-laolao-mode", "metre");
    });

    const hasBundledRule = await page.evaluate(() => {
      const visit = (rules) => {
        for (const rule of rules) {
          const selector = rule.selectorText || "";
          if (
            selector.includes(".pinkie-session-branch") &&
            selector.includes('data-laolao-mode="metre"') &&
            rule.style &&
            rule.style.getPropertyValue("margin-inline-start").trim() === "14px"
          ) {
            return true;
          }
          if (rule.cssRules && visit(rule.cssRules)) {
            return true;
          }
        }
        return false;
      };
      for (const sheet of document.styleSheets) {
        let rules;
        try {
          rules = sheet.cssRules;
        } catch {
          continue;
        }
        if (rules && visit(rules)) {
          return true;
        }
      }
      return false;
    });
    if (!hasBundledRule) {
      throw new Error(
        'cle-core CSS is missing html[data-laolao-mode="metre"] #laolao-session-manager .pinkie-session-branch { margin-inline-start: 14px }',
      );
    }

    const probeMargin = await page.evaluate(() => {
      const manager = document.querySelector("#laolao-session-manager");
      if (!manager) {
        return null;
      }
      const probe = document.createElement("div");
      probe.className = "pinkie-session-branch";
      manager.appendChild(probe);
      const value = getComputedStyle(probe).marginInlineStart;
      probe.remove();
      return value;
    });
    if (probeMargin !== "14px") {
      throw new Error(
        `expected .pinkie-session-branch margin-inline-start 14px, got ${probeMargin}`,
      );
    }

    if (interceptedCss < 1) {
      throw new Error("laolao-metre-children.css was never requested/intercepted");
    }
  },
});
