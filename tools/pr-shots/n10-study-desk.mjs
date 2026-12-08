// Run with: node --import tsx tools/pr-shots/n10-study-desk.mjs --out shots
// N10: Study Desk host migrated from laolao-study-desk.js into cle-core
// (ui/src/lib/study-desk/study-desk-boot.ts). The installed Pinkie bundle still
// ships the legacy injection, so before navigation the files this PR retires are
// answered with 200 and an empty body (see stubLegacyInjection):
//   - laolao-study-desk*.js
//   - laolao-study-desk*.css
// No other injection is blocked. Shots: Pinkie mode, 1440 / 820, day / night.
import assert from "node:assert/strict";
import { captureShots } from "./lib.mjs";

if ((process.env.SHOTS_MODE || "pinkie") !== "pinkie") {
  throw new Error("n10-study-desk.mjs needs SHOTS_MODE=pinkie");
}

const SESSION_KEY = "agent:learning:main";
const scenario = {
  assistantName: "Pinkie",
  sessionKey: SESSION_KEY,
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

async function stubLegacyInjection({ page }) {
  await page.route(/\/laolao-study-desk[^/]*\.js(\?.*)?$/, (route) =>
    route.fulfill({ status: 200, contentType: "text/javascript", body: "" }),
  );
  // Blank the legacy stylesheet too, so the shots show cle-core's own copy.
  await page.route(/\/laolao-study-desk[^/]*\.css(\?.*)?$/, (route) =>
    route.fulfill({ status: 200, contentType: "text/css", body: "" }),
  );
  // The legacy <script src*="/laolao-study-desk.js"> tag in <head> would make the
  // native boot see the old injection and bail out; strip it from the HTML.
  await page.route(
    (url) => !/\.(js|css|map|png|svg|ico|woff2?)$/.test(url.pathname),
    async (route) => {
      const request = route.request();
      if (request.resourceType() !== "document") {
        return route.fallback();
      }
      const response = await route.fetch();
      const html = (await response.text()).replace(
        /<script\b[^>]*\bsrc=["'][^"']*\/laolao-study-desk[^"']*["'][^>]*>\s*<\/script>/gi,
        "",
      );
      await route.fulfill({ response, body: html });
    },
  );
  await page.addInitScript(() => {
    localStorage.setItem("laolao:active-mode", "learning");
    localStorage.setItem("laolao.workspaceMode.v1", "learning");
    window.n10GlobalsBefore = Object.keys(window).filter((k) => k.startsWith("__"));
  });
}

async function openDesk({ page, theme }) {
  const desk = page.locator("#pinkie-study-desk");
  await desk.waitFor({ timeout: 30_000 });

  // Native host owns the desk; the retired injection must not have run.
  const state = await page.evaluate(() => ({
    legacy: Object.hasOwn(window, "__pinkieStudyDesk"),
    added: Object.keys(window)
      .filter((k) => k.startsWith("__"))
      .filter((k) => !(window.n10GlobalsBefore || []).includes(k)),
  }));
  assert.equal(state.legacy, false, "legacy window.__pinkieStudyDesk must stay absent");
  assert.deepEqual(state.added, [], "new code must not publish window.__* globals");

  // Day/night: root theme follows the single native night writer.
  const want = theme === "dark" ? "night" : "day";
  await page.waitForFunction(
    (expected) => document.querySelector("#pinkie-study-desk")?.dataset.theme === expected,
    want,
  );
  assert.equal(
    await page.evaluate(() => document.documentElement.hasAttribute("data-pinkie-night")),
    theme === "dark",
    "html[data-pinkie-night] must match the theme",
  );

  // Shadow DOM stylesheets must not use :host-context().
  const hostContext = await page.evaluate(() => {
    const sheets = [...document.styleSheets];
    const roots = [...document.querySelectorAll("*")].map((n) => n.shadowRoot).filter(Boolean);
    for (const root of roots) {
      sheets.push(...root.adoptedStyleSheets, ...root.styleSheets);
    }
    return sheets.some((sheet) => {
      try {
        return [...sheet.cssRules].some((r) => r.cssText.includes(":host-context"));
      } catch {
        return false;
      }
    });
  });
  assert.equal(hostContext, false, ":host-context() is not allowed in Shadow DOM styles");

  // Metre surface: no explanatory copy.
  assert.equal(
    await page.locator("#pinkie-study-desk [data-explain], #pinkie-study-desk .metre-hint").count(),
    0,
    "Metre surface must carry no explanatory text",
  );
}

await captureShots({
  name: "n10-study-desk",
  route: `chat?session=${encodeURIComponent(SESSION_KEY)}`,
  scenario,
  prepare: stubLegacyInjection,
  setup: openDesk,
});
