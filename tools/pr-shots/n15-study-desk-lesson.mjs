// Run with: node --import tsx tools/pr-shots/n15-study-desk-lesson.mjs --out shots
// N15: lesson view wired onto the native Study Desk host
// (ui/src/lib/study-desk-views/lesson-wire.ts, mounted from study-desk-boot.ts).
// The installed Pinkie bundle still ships the legacy injection, so before navigation
// every file matching laolao-study-desk[^/]*\.(js|css) is answered with 200 and an
// empty body (not just the lesson one). Shots: Pinkie mode, 1440 / 820, day / night.
import assert from "node:assert/strict";
import { captureShots } from "./lib.mjs";

if ((process.env.SHOTS_MODE || "pinkie") !== "pinkie") {
  throw new Error("n15-study-desk-lesson.mjs needs SHOTS_MODE=pinkie");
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
  // Block the whole legacy study-desk family, not only the lesson part.
  await page.route(/\/laolao-study-desk[^/]*\.(js|css)(\?.*)?$/, (route) => {
    const isCss = /\.css(\?.*)?$/.test(route.request().url());
    return route.fulfill({
      status: 200,
      contentType: isCss ? "text/css" : "text/javascript",
      body: "",
    });
  });
  await page.addInitScript(() => {
    localStorage.setItem("laolao:active-mode", "learning");
    localStorage.setItem("laolao.workspaceMode.v1", "learning");
    window.n15GlobalsBefore = Object.keys(window).filter((k) => k.startsWith("__"));
  });
}

async function openLesson({ page, theme }) {
  const desk = page.locator("#pinkie-study-desk");
  await desk.waitFor({ timeout: 30_000 });

  const state = await page.evaluate(() => ({
    legacy: Object.hasOwn(window, "__pinkieStudyDesk"),
    added: Object.keys(window)
      .filter((k) => k.startsWith("__"))
      .filter((k) => !(window.n15GlobalsBefore || []).includes(k)),
  }));
  assert.equal(state.legacy, false, "legacy window.__pinkieStudyDesk must stay absent");
  assert.deepEqual(state.added, [], "lesson wiring must not publish window.__* globals");

  const want = theme === "dark" ? "night" : "day";
  await page.waitForFunction(
    (expected) => document.querySelector("#pinkie-study-desk")?.dataset.theme === expected,
    want,
  );

  // Switch the stage to the lesson ("讲") mode when its tab is present.
  const learn = page.locator('#pinkie-study-desk [data-stage-mode="learn"]').first();
  if (await learn.count()) {
    await learn.click();
    await page.waitForTimeout(300);
  }

  const css = await page.evaluate(() => {
    const sheets = [...document.styleSheets];
    const roots = [...document.querySelectorAll("*")].map((n) => n.shadowRoot).filter(Boolean);
    for (const root of roots) {
      sheets.push(...root.adoptedStyleSheets, ...root.styleSheets);
    }
    const text = sheets
      .map((sheet) => {
        try {
          return [...sheet.cssRules].map((r) => r.cssText).join("\n");
        } catch {
          return "";
        }
      })
      .join("\n");
    return { hostContext: text.includes(":host-context"), important: text.includes("!important") };
  });
  assert.equal(css.hostContext, false, ":host-context() is not allowed in Shadow DOM styles");
  assert.equal(
    await page.locator("#pinkie-study-desk [data-explain], #pinkie-study-desk .metre-hint").count(),
    0,
    "Metre surface must carry no explanatory text",
  );
}

await captureShots({
  name: "n15-study-desk-lesson",
  route: `chat?session=${encodeURIComponent(SESSION_KEY)}`,
  scenario,
  prepare: stubLegacyInjection,
  setup: openLesson,
});
