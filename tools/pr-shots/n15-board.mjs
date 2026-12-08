// Run with: node --import tsx tools/pr-shots/n15-board.mjs --out shots
// N15 board: the learning board is registered by cle-core's native Study Desk
// (ui/src/lib/study-desk/study-desk.ts). Before navigation the legacy files this PR
// retires are answered with 200 and an empty body:
//   - laolao-study-desk-board*.js
//   - laolao-study-desk-board*.css
// Shots: Pinkie mode, 1440 / 820, day / night. If the installed bundle cannot be
// reached (bare mode), run with SHOTS_MODE=bare and say so in the PR.
import assert from "node:assert/strict";
import { captureShots } from "./lib.mjs";

if ((process.env.SHOTS_MODE || "pinkie") !== "pinkie") {
  console.warn("n15-board: running bare (SHOTS_MODE != pinkie); legacy injection is not present");
}

const SESSION_KEY = "agent:learning:main";
const methodResponses = {
  "skills.status": {
    workspaceDir: "/mock/workspace",
    managedSkillsDir: "/mock/skills",
    skills: [],
  },
  "pinkie.session.lineage": { children: {}, states: {}, away: {} },
  "pinkie.session.title.metadata": { rows: {} },
  "exec.approval.list": { approvals: [] },
  "plugin.approval.list": { approvals: [] },
  "pinkie.learning.desk.metrics": {
    minutes: { total: 245, delta: 0.2, series: [20, 35, 30, 45, 40, 38, 37] },
    answered: { total: 96, independentRate: 0.72, series: [10, 14, 12, 16, 15, 14, 15] },
    reviews: { done: 31, backlog: 6, series: [3, 5, 4, 6, 5, 4, 4] },
    streak: { current: 6, best: 11, series: [1, 1, 1, 1, 1, 1, 1] },
    learning: { total: 144, learned: 40, practiced: 22, mastered: 9, learnedNotPracticed: 18 },
    pace: null,
  },
  "pinkie.learning.desk.digest": {
    rows: [{ id: "E1", label: "近 7 天", values: { minutes: 245 } }],
  },
  "pinkie.learning.desk.insight": {
    status: "ok",
    headline: "这周稳步<em>前进</em>",
    findings: [{ text: "每天坚持学习，节奏稳定。", evidence: ["E1"] }],
  },
  "pinkie.learning.ref.receipts": { receipts: [] },
};
const scenario = {
  assistantName: "Pinkie",
  sessionKey: SESSION_KEY,
  historyMessages: [],
  methodResponses,
};

async function stubLegacyInjection({ page }) {
  await page.route(/\/laolao-study-desk-board[^/]*\.js(\?.*)?$/, (route) =>
    route.fulfill({ status: 200, contentType: "text/javascript", body: "" }),
  );
  await page.route(/\/laolao-study-desk-board[^/]*\.css(\?.*)?$/, (route) =>
    route.fulfill({ status: 200, contentType: "text/css", body: "" }),
  );
  await page.addInitScript(() => {
    localStorage.setItem("laolao:active-mode", "learning");
    localStorage.setItem("laolao.workspaceMode.v1", "learning");
    window.n15GlobalsBefore = Object.keys(window).filter((k) => k.startsWith("__"));
  });
}

async function openBoard({ page, theme }) {
  const desk = page.locator("#pinkie-study-desk");
  await desk.waitFor({ timeout: 30_000 });
  await page.locator('#pinkie-study-desk [data-go="board"]').first().click();
  await page.locator("#pinkie-study-desk .b-metric").first().waitFor({ timeout: 30_000 });
  assert.equal(
    await page.locator("#pinkie-study-desk .b-metric").count(),
    4,
    "board shows four metrics",
  );
  const added = await page.evaluate(() =>
    Object.keys(window)
      .filter((k) => k.startsWith("__"))
      .filter((k) => !(window.n15GlobalsBefore || []).includes(k)),
  );
  assert.deepEqual(added, [], "new code must not publish window.__* globals");
  const want = theme === "dark" ? "night" : "day";
  await page.waitForFunction(
    (expected) => document.querySelector("#pinkie-study-desk")?.dataset.theme === expected,
    want,
  );
}

await captureShots({
  name: "n15-board",
  route: "chat",
  scenario,
  prepare: stubLegacyInjection,
  setup: openBoard,
});
