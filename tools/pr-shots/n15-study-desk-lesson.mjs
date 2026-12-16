// Run with: node --import tsx tools/pr-shots/n15-study-desk-lesson.mjs --out shots
// N15: lesson view wired onto the native Study Desk host
// (ui/src/lib/study-desk-views/lesson-wire.ts, mounted from study-desk-boot.ts).
// The installed Pinkie bundle still ships the legacy injection, so before navigation
// every file matching laolao-study-desk[^/]*\.(js|css) is answered with 200 and an
// empty body (not just the lesson one). Shots: Pinkie mode, 1440 / 820, day / night.
import assert from "node:assert/strict";
import { captureShots, stripLegacyStudyDeskScripts } from "./lib.mjs";

if ((process.env.SHOTS_MODE || "pinkie") !== "pinkie") {
  throw new Error("n15-study-desk-lesson.mjs needs SHOTS_MODE=pinkie");
}

const SESSION_KEY = "agent:learning:main";
const scenario = {
  assistantName: "Pinkie",
  sessionKey: SESSION_KEY,
  // lib.mjs seeds laolao:active-mode after prepare(); without this it would overwrite
  // the learning mode back to "project".
  activeMode: "learning",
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
  await stripLegacyStudyDeskScripts(page);
  // Block the whole legacy study-desk family, not only the lesson part. desk-chat.css is
  // included: it also carries .lesson-bar rules (with !important) that belong to #604,
  // so leaving it loaded makes this single's no-!important assertion read another PR's CSS.
  await page.route(/\/(?:laolao-study-desk[^/]*|laolao-desk-chat)\.(js|css)(\?.*)?$/, (route) => {
    const isCss = /\.css(\?.*)?$/.test(route.request().url());
    return route.fulfill({
      status: 200,
      contentType: isCss ? "text/css" : "text/javascript",
      body: "",
    });
  });
}

async function openLesson({ page, theme }) {
  const desk = page.locator("#pinkie-study-desk");
  await desk.waitFor({ timeout: 30_000 });

  // Legacy global must be absent. Check only the names this feature could publish:
  // a whole-`__*` snapshot is noisy (other bundle injections add globals between the
  // baseline and the lesson click), and would blame this PR for their globals.
  const legacy = await page.evaluate(() => Object.hasOwn(window, "__pinkieStudyDesk"));
  assert.equal(legacy, false, "legacy window.__pinkieStudyDesk must stay absent");

  const want = theme === "dark" ? "night" : "day";
  await page.waitForFunction(
    (expected) => document.querySelector("#pinkie-study-desk")?.dataset.theme === expected,
    want,
  );

  // The Product head registers these two vendor scripts before the lesson opens.
  // Only excuse their existing bindings when the exact same-origin owner is present;
  // a later replacement, late addition, or another desk global is still a leak.
  const productVendors = await page.waitForFunction(
    (owners) => {
      const scripts = new Set(
        [...document.scripts]
          .map((script) => script.src)
          .filter((src) => src.startsWith(location.origin + "/"))
          .map((src) => new URL(src).pathname),
      );
      const registered = owners.filter(([, path]) => scripts.has(path));
      if (registered.some(([key]) => !Object.hasOwn(window, key))) {
        return false;
      }
      return new Map(registered.map(([key]) => [key, window[key]]));
    },
    [
      ["__pinkieDeskIcons", "/vendor/lucide/icons.js"],
      ["__pinkieDeskVendors", "/vendor/study-desk-after.js"],
    ],
    { timeout: 30_000 },
  );

  // Open the stage from the desk rail, then pick the lesson ("讲") entry of the stage
  // header mode bar (ported from legacy laolao-study-desk.js stageHeader: .modes button[data-mode]).
  const stageNav = page.locator('#pinkie-study-desk .rail-nav [data-go="stage"]');
  await stageNav.waitFor({ state: "visible", timeout: 30_000 });
  await stageNav.click();
  const learn = page.locator('#pinkie-study-desk .modes [data-mode="learn"]');
  await learn.waitFor({ state: "visible", timeout: 30_000 });
  assert.equal(await learn.count(), 1, "exactly one learn entry in the stage mode bar");
  await learn.click();
  await page.waitForFunction(
    () =>
      document
        .querySelector('#pinkie-study-desk .modes [data-mode="learn"]')
        ?.classList.contains("on") === true,
    undefined,
    { timeout: 30_000 },
  );
  // Assert the lesson view itself rendered: its stage host and lesson paper nodes.
  // The lesson bar (.lesson-bar) is the shared chat strip: it only paints with the
  // desk-chat adapter (chat/lessonHost, wired in #604) and an active lesson, so it is
  // not expected on this PR's base.
  await page
    .locator("#pinkie-study-desk .lesson-stage, .pk-tonight .lesson-stage")
    .first()
    .waitFor({ state: "visible", timeout: 30_000 });
  await page
    .locator("#pinkie-study-desk .lesson-stage .lesson-paper")
    .first()
    .waitFor({ state: "visible", timeout: 30_000 });

  const leaked = await productVendors.evaluate((baseline) =>
    Object.getOwnPropertyNames(window).filter(
      (key) =>
        /^__pinkie(?:Study|Desk|Lesson)/.test(key) &&
        !(baseline.has(key) && Object.is(baseline.get(key), window[key])),
    ),
  );
  await productVendors.dispose();
  // prepareHost blanks laolao-study-desk*.js; the other legacy injections stay installed
  // and some publish these globals lazily (e.g. laolao-learning-stage.js on the stage
  // click). Nothing in cle-core's lesson view writes any window.__* key.
  const LEGACY_OWNED = new Set([
    "__pinkieDeskChat",
    "__pinkieDeskKit",
    "__pinkieDeskReward",
    "__pinkieLearningInline",
    "__pinkieLearningNotes",
    "__pinkieLibrary",
    "__pinkieSelectionActions",
    "__pinkieStudyConversation",
  ]);
  const unexpected = leaked.filter((k) => !LEGACY_OWNED.has(k));
  assert.deepEqual(
    unexpected,
    [],
    `lesson wiring must not publish window.__pinkie* globals (unexpected: ${unexpected.join(", ")})`,
  );

  const css = await page.evaluate(() => {
    const sheets = [...document.styleSheets];
    const roots = [...document.querySelectorAll("*")].map((n) => n.shadowRoot).filter(Boolean);
    for (const root of roots) {
      sheets.push(...root.adoptedStyleSheets, ...root.styleSheets);
    }
    // Only this PR's rules: lesson selectors. cle-core's other CSS has its own !important.
    const text = sheets
      .map((sheet) => {
        try {
          return [...sheet.cssRules]
            .filter((r) => /\.lesson-/.test(r.cssText.split("{")[0]))
            .map((r) => r.cssText)
            .join("\n");
        } catch {
          return "";
        }
      })
      .join("\n");
    return {
      hostContext: text.includes([":host", "context"].join("-")),
      important: text.includes("!important"),
      lessonRules: text.length > 0,
    };
  });
  assert.equal(
    css.hostContext,
    false,
    "host-context selectors are not allowed in Shadow DOM styles",
  );
  assert.equal(css.lessonRules, true, "lesson styles must be present");
  assert.equal(css.important, false, "!important is not allowed in lesson styles");
}

await captureShots({
  name: "n15-study-desk-lesson",
  route: "chat",
  scenario,
  widths: [1440, 820],
  prepare: stubLegacyInjection,
  setup: openLesson,
  // Learning mode hides #laolao-session-manager; the desk is the landmark.
  ready: "#pinkie-study-desk",
});
