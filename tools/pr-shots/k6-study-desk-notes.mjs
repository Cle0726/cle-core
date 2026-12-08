// Run with: node --import tsx tools/pr-shots/k6-study-desk-notes.mjs --out shots
// K6: Study Desk notebook (ported from laolao-study-desk-notes.js + .css). The view now
// mounts from ui/src/lib/study-desk-views/notes.ts via the native controller's
// registerView("notes", ...), styled by ui/src/styles/study-desk-views.css.
// Note: installStudyDesk() is not yet called from ui/src/main.ts, so until that lands
// these shots show what the notebook page renders with the legacy notes files blocked.
import { captureShots } from "./lib.mjs";

const sessionKey = "agent:learning:main";

const scenario = {
  assistantName: "Pinkie",
  sessionKey,
  models: [{ provider: "openai", id: "gpt-5.5", name: "GPT-5.5" }],
  historyMessages: [],
  methodResponses: {
    "pinkie.learning.focus.status": { active: false },
    "pinkie.learning.notes.toc": {
      inbox: 1,
      today: { count: 2 },
      resting: 0,
      mistakes: 0,
      moved: 0,
      exams: [],
    },
    "pinkie.learning.notes.list": {
      notes: [
        {
          id: "n1",
          content: "do-while 至少执行一次",
          suggestion: { exam: "other", subject: "C 语言", noteType: "规则" },
        },
      ],
      triage: { state: "idle" },
    },
  },
};

await captureShots({
  name: "k6-study-desk-notes",
  route: "chat",
  widths: [1440, 820],
  scenario,
  async setup({ page }) {
    // Blocked legacy injection files (200, empty body): laolao-study-desk-notes.js and
    // laolao-study-desk-notes.css. The notebook and its styles can then only come from
    // the native study-desk modules.
    await page.route(/\/laolao-study-desk-notes\.(?:js|css)(?:\?|$)/, (route) =>
      route.fulfill({
        status: 200,
        contentType: route.request().url().includes(".css") ? "text/css" : "text/javascript",
        body: "",
      }),
    );
    // captureShots seeds project mode; this init script runs after it, so the reload
    // boots straight into learning mode, where the Study Desk mounts.
    await page.addInitScript(() => {
      localStorage.setItem("laolao:active-mode", "learning");
      localStorage.setItem("laolao.workspaceMode.v1", "learning");
      const markLearning = () =>
        document.documentElement?.setAttribute("data-laolao-mode", "learning");
      markLearning();
      document.addEventListener("readystatechange", () => {
        if (document.readyState === "interactive") {
          markLearning();
        }
      });
    });
    await page.reload();
    await page.locator('html[data-laolao-mode="learning"]').waitFor({ state: "attached" });
    await page.locator("#laolao-splash").waitFor({ state: "hidden", timeout: 30_000 });
    await page.locator("#pinkie-study-desk").waitFor({ timeout: 30_000 });
    await page.locator('#pinkie-study-desk [data-go="notes"]').first().click();
    await page
      .locator('#pinkie-study-desk .view[data-view="notes"]')
      .waitFor({ state: "attached", timeout: 30_000 });
  },
});
