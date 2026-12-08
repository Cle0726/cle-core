// Run with: node --import tsx tools/pr-shots/n10-study-desk.mjs --out shots
// N10: Study Desk host migrated from laolao-study-desk.js into cle-core
// (ui/src/lib/study-desk/study-desk-boot.ts). The installed Pinkie bundle still
// ships the legacy injection, so before navigation (see stubLegacyInjection):
//   - the main document's <script src=".../laolao-study-desk.js"> element is
//     removed, because installStudyDesk() stands down while that tag is in the DOM;
//   - laolao-study-desk*.js and laolao-study-desk*.css are answered with 200 and
//     an empty body, so the shots show cle-core's own host and stylesheet.
// No other injection is blocked. Shots: Pinkie mode, 1440 / 820, day / night.
import assert from "node:assert/strict";
import { captureShots } from "./lib.mjs";

if ((process.env.SHOTS_MODE || "pinkie") !== "pinkie") {
  throw new Error("n10-study-desk.mjs needs SHOTS_MODE=pinkie");
}

const SESSION_KEY = "agent:learning:main";
const LEGACY_TAG = /<script\b[^>]*\/laolao-study-desk\.js[^>]*>\s*<\/script>[^\S\n]*\n?/g;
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

let strippedTags = 0;

async function stubLegacyInjection({ page }) {
  strippedTags = 0;
  await page.route(/\/laolao-study-desk[^/]*\.js(\?.*)?$/, (route) =>
    route.fulfill({ status: 200, contentType: "text/javascript", body: "" }),
  );
  // Blank the legacy stylesheet too, so the shots show cle-core's own copy.
  await page.route(/\/laolao-study-desk[^/]*\.css(\?.*)?$/, (route) =>
    route.fulfill({ status: 200, contentType: "text/css", body: "" }),
  );
  // Drop the legacy <script> element from the main document: an empty response
  // alone leaves the tag in the DOM, the boot guard matches it and the native
  // desk never mounts.
  await page.route("**/*", async (route) => {
    if (route.request().resourceType() !== "document") {
      await route.fallback();
      return;
    }
    const response = await route.fetch();
    const html = await response.text();
    const body = html.replace(LEGACY_TAG, () => {
      strippedTags += 1;
      return "";
    });
    await route.fulfill({ response, body });
  });
  await page.addInitScript(() => {
    localStorage.setItem("laolao:active-mode", "learning");
    localStorage.setItem("laolao.workspaceMode.v1", "learning");
  });
}

async function openDesk({ page, theme }) {
  assert.ok(strippedTags > 0, "the legacy laolao-study-desk.js tag must be stripped from the page");
  const desk = page.locator("#pinkie-study-desk");
  await desk.waitFor({ timeout: 30_000 });

  // Native host owns the desk; the retired injection must not have run, and this
  // PR publishes no window.__pinkieStudyDesk* global of its own.
  const state = await page.evaluate(() => ({
    legacyTag: document.querySelectorAll('script[src*="/laolao-study-desk.js"]').length,
    deskGlobals: Object.keys(window).filter((k) => k.startsWith("__pinkieStudyDesk")),
  }));
  assert.equal(state.legacyTag, 0, "legacy laolao-study-desk.js tag must be gone");
  assert.deepEqual(state.deskGlobals, [], "no window.__pinkieStudyDesk* global may exist");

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

// captureShots only accepts a bare path (lib.mjs rejects query strings); the session is
// selected through scenario.sessionKey, which lib.mjs seeds into the control settings.
await captureShots({
  name: "n10-study-desk",
  route: "chat",
  scenario,
  prepare: stubLegacyInjection,
  setup: openDesk,
  // The sidebar session list is hidden in learning mode; the desk is the landmark.
  ready: "#pinkie-study-desk",
});
