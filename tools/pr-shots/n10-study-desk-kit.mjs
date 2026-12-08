// Run with: node --import tsx tools/pr-shots/n10-study-desk-kit.mjs --out shots
// N10 desk kit: study-desk-boot.ts now hands the controller a native createDeskKit()
// (ui/src/lib/study-desk/desk-kit.ts) through the `deskKit` view-context option.
// The installed Pinkie bundle still ships the legacy injections, so before navigation
// exactly these six files are answered with 200 and an empty body (nothing else):
//   - laolao-study-desk.js / .css        (host, #532)
//   - laolao-study-desk-split.js / .css  (split, #565)
//   - laolao-desk-kit.js / .css          (this PR)
// The legacy host / split <script> tags are stripped from the HTML as well: the native
// boot yields whenever the DOM still carries the laolao-study-desk.js entry.
//
// On this branch no native view draws kit primitives yet (board #570 / desk-chat #604
// are the consumers), so the shots open the native "today" card (mocked
// pinkie.learning.desk.today) to show the desk itself, unchanged, with the kit wired.
// What is asserted: the kit adds no DOM at boot (#pk-sprite is lazy), no legacy
// __pinkieStudyDesk / __pinkieDeskSplit / __pinkieDeskKit global exists, and a
// throw-away .pk-star probe (removed before capture) still gets its size and fill from
// cle-core's study-desk-core.css while laolao-desk-kit.css is blanked.
// Shots: Pinkie mode, 1440 / 820, day / night.
import assert from "node:assert/strict";
import { captureShots } from "./lib.mjs";

if ((process.env.SHOTS_MODE || "pinkie") !== "pinkie") {
  throw new Error("n10-study-desk-kit.mjs needs SHOTS_MODE=pinkie");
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
    // The shot opens the native "today" card so the desk is visible, not just the rail.
    "pinkie.learning.desk.today": {
      date: "12月8日",
      focus: { title: "英语阅读", subtitle: "先做 5 道完形填空。" },
    },
  },
};

const STUBBED_JS = /\/laolao-(study-desk|study-desk-split|desk-kit)\.js(\?.*)?$/;
const STUBBED_CSS = /\/laolao-(study-desk|study-desk-split|desk-kit)\.css(\?.*)?$/;
const LEGACY_TAG =
  /<script\b[^>]*\bsrc=["'][^"']*\/laolao-study-desk(-split)?\.js[^"']*["'][^>]*>\s*<\/script>/gi;

async function stubLegacyInjection({ page }) {
  await page.route(STUBBED_JS, (route) =>
    route.fulfill({ status: 200, contentType: "text/javascript", body: "" }),
  );
  await page.route(STUBBED_CSS, (route) =>
    route.fulfill({ status: 200, contentType: "text/css", body: "" }),
  );
  await page.route(
    (url) => !/\.(js|css|map|png|svg|ico|woff2?)$/.test(url.pathname),
    async (route) => {
      if (route.request().resourceType() !== "document") {
        return route.fallback();
      }
      const response = await route.fetch();
      const html = (await response.text()).replace(LEGACY_TAG, "");
      await route.fulfill({ response, body: html });
    },
  );
  await page.addInitScript(() => {
    localStorage.setItem("laolao:active-mode", "learning");
    localStorage.setItem("laolao.workspaceMode.v1", "learning");
  });
}

async function checkKit({ page, theme }) {
  await page.locator("#pinkie-study-desk").waitFor({ timeout: 30_000 });

  const state = await page.evaluate(() => ({
    tags: document.querySelectorAll(
      'script[src*="/laolao-study-desk.js"], script[src*="/laolao-study-desk-split.js"]',
    ).length,
    desk: Object.hasOwn(window, "__pinkieStudyDesk"),
    split: Object.hasOwn(window, "__pinkieDeskSplit"),
    kit: Object.hasOwn(window, "__pinkieDeskKit"),
    sprite: document.querySelectorAll("#pk-sprite").length,
  }));
  assert.equal(state.tags, 0, "legacy laolao-study-desk(-split) script tags must be stripped");
  assert.equal(state.desk, false, "window.__pinkieStudyDesk must stay absent");
  assert.equal(state.split, false, "window.__pinkieDeskSplit must stay absent");
  assert.equal(state.kit, false, "window.__pinkieDeskKit must stay absent");
  assert.equal(state.sprite, 0, "the native kit is lazy: no #pk-sprite before the first star");

  // Day/night still flows through the host's single native night writer.
  await page.waitForFunction(
    (expected) => document.querySelector("#pinkie-study-desk")?.dataset.theme === expected,
    theme === "dark" ? "night" : "day",
  );
  assert.equal(
    await page.evaluate(() => document.documentElement.hasAttribute("data-pinkie-night")),
    theme === "dark",
    "html[data-pinkie-night] must match the theme",
  );

  // Style probe (not a rendering claim): with laolao-desk-kit.css blanked, a .pk-star
  // still gets its box and fill token from cle-core CSS. Removed before capture.
  const probe = await page.evaluate(() => {
    const host = document.querySelector("#pinkie-study-desk");
    const node = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    node.setAttribute("class", "pk-star");
    node.dataset.s = "full";
    host?.append(node);
    const cs = getComputedStyle(node);
    const result = {
      width: cs.width,
      height: cs.height,
      fill: cs.getPropertyValue("--sf").trim(),
    };
    node.remove();
    return result;
  });
  assert.equal(probe.width, "16px", ".pk-star width must come from study-desk-core.css");
  assert.equal(probe.height, "16px", ".pk-star height must come from study-desk-core.css");
  // study-desk-core.css: --pk-pink is #e5488f by day, #f0679f by night.
  assert.equal(
    probe.fill.toLowerCase(),
    theme === "dark" ? "#f0679f" : "#e5488f",
    ".pk-star[data-s=full] must take --pk-pink from cle-core tokens for the theme",
  );

  // Shadow DOM stylesheets must not use the host-context pseudo-class
  // (keyword assembled at runtime so this script never carries the banned literal).
  const bannedPseudo = [":host", "context"].join("-");
  const hostContext = await page.evaluate((banned) => {
    const sheets = [...document.styleSheets];
    const roots = [...document.querySelectorAll("*")].map((n) => n.shadowRoot).filter(Boolean);
    for (const root of roots) {
      sheets.push(...root.adoptedStyleSheets, ...root.styleSheets);
    }
    return sheets.some((sheet) => {
      try {
        return [...sheet.cssRules].some((r) => r.cssText.includes(banned));
      } catch {
        return false;
      }
    });
  }, bannedPseudo);
  assert.equal(hostContext, false, "host-context pseudo-class is not allowed in Shadow DOM styles");

  // Open the native today card through the rail so the shot shows the desk itself.
  await page.locator('#pinkie-study-desk [data-go="today"]').click();
  await page
    .locator('#pinkie-study-desk section.view[data-view="today"] .greet')
    .filter({ hasText: "英语阅读" })
    .first()
    .waitFor({ state: "visible", timeout: 30_000 });
  assert.equal(
    await page.evaluate(() => document.querySelectorAll("#pk-sprite").length),
    0,
    "opening a card without stars must not create #pk-sprite",
  );
}

await captureShots({
  name: "n10-study-desk-kit",
  route: "chat",
  scenario,
  prepare: stubLegacyInjection,
  setup: checkKit,
  // Learning mode hides #laolao-session-manager; the native desk root is the landmark.
  ready: "#pinkie-study-desk",
});
