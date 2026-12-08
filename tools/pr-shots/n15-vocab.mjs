// Run with: node --import tsx tools/pr-shots/n15-vocab.mjs --out shots
// N15: Study Desk vocab view registered natively on the N10 host
// (ui/src/lib/study-desk/vocab-wire.ts). The installed Pinkie bundle still ships
// the legacy injection, so before navigation the files this PR retires are
// answered with 200 and an empty body:
//   - laolao-study-desk*.js
//   - laolao-study-desk*.css
// and the <script src=".../laolao-study-desk*.js"> tags are removed from the HTML
// so the native host does not treat itself as inert.
// Shots: Pinkie mode only, 1440 / 820, day / night.
import assert from "node:assert/strict";
import { captureShots, stripLegacyStudyDeskScripts } from "./lib.mjs";

if ((process.env.SHOTS_MODE || "pinkie") !== "pinkie") {
  throw new Error("n15-vocab.mjs needs SHOTS_MODE=pinkie");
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
  await stripLegacyStudyDeskScripts(page);
  await page.route(/\/laolao-study-desk[^/]*\.js(\?.*)?$/, (route) =>
    route.fulfill({ status: 200, contentType: "text/javascript", body: "" }),
  );
  await page.route(/\/laolao-study-desk[^/]*\.css(\?.*)?$/, (route) =>
    route.fulfill({ status: 200, contentType: "text/css", body: "" }),
  );
  await page.addInitScript(() => {
    localStorage.setItem("laolao:active-mode", "learning");
    localStorage.setItem("laolao.workspaceMode.v1", "learning");
  });
}

async function openVocab({ page, theme }) {
  const desk = page.locator("#pinkie-study-desk");
  await desk.waitFor({ timeout: 30_000 });

  // Legacy tag must be gone from the document so the native host takes over.
  const legacyTag = await page.evaluate(
    () => document.querySelector('script[src*="laolao-study-desk"]') === null,
  );
  assert.equal(legacyTag, true, "legacy laolao-study-desk script tag must be stripped");

  // Switch into the vocab view through the native rail button.
  await page.locator('#pinkie-study-desk [data-go="vocab"]').click();
  const vocab = page.locator("#pinkie-study-desk .pinkie-vocab");
  await vocab.waitFor({ timeout: 30_000 });

  // Drawn natively: retired injection must not have run, no forbidden window.__pinkie* globals.
  const legacy = await page.evaluate(() => Object.hasOwn(window, "__pinkieStudyDesk"));
  assert.equal(legacy, false, "legacy window.__pinkieStudyDesk must stay absent");
  const leaked = await page.evaluate(() =>
    Object.keys(window).filter((k) =>
      /^__pinkieStudy|^__pinkieDesk|^__pinkieLearningInline|^__pinkieVocab/.test(k),
    ),
  );
  assert.deepEqual(leaked, [], "new code must not publish forbidden window.__pinkie* globals");
  assert.equal(
    await page.evaluate(() => document.querySelector("#pinkie-study-desk")?.dataset.view),
    "vocab",
    "desk must be on the vocab view",
  );

  const want = theme === "dark" ? "night" : "day";
  await page.waitForFunction(
    (expected) => document.querySelector("#pinkie-study-desk")?.dataset.theme === expected,
    want,
  );
}

await captureShots({
  name: "n15-vocab",
  route: `chat?session=${encodeURIComponent(SESSION_KEY)}`,
  scenario,
  prepare: stubLegacyInjection,
  setup: openVocab,
});
