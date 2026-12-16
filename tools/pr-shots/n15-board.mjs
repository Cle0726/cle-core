// Run with: node --import tsx tools/pr-shots/n15-board.mjs --out shots
// N15 board: the learning board is registered by cle-core's native Study Desk
// (ui/src/lib/study-desk/study-desk.ts). Before navigation the legacy files this PR
// retires are answered with 200 and an empty body:
//   - laolao-study-desk*.js   (legacy host + legacy board)
//   - laolao-study-desk*.css
// and the <script src=".../laolao-study-desk*.js"> tags are removed from the HTML:
// the native host yields while the laolao-study-desk.js entry is in the DOM.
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
  // Block the whole legacy host + legacy board (laolao-study-desk*.js/.css), so the
  // screenshot shows only the native host and the native board.
  await page.route(/\/laolao-study-desk[^/]*\.js(\?.*)?$/, (route) =>
    route.fulfill({ status: 200, contentType: "text/javascript", body: "" }),
  );
  await page.route(/\/laolao-study-desk[^/]*\.css(\?.*)?$/, (route) =>
    route.fulfill({ status: 200, contentType: "text/css", body: "" }),
  );
  await page.route(
    (url) => !/\.(js|css|map|png|svg|ico|woff2?)$/.test(url.pathname),
    async (route) => {
      if (route.request().resourceType() !== "document") {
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
  });
}

// Derived from the mocked pinkie.learning.desk.metrics payload above.
const EXPECTED_METRICS = [
  { label: "专注", number: "245", unit: "分钟", note: "比上期多 20%" },
  { label: "作答", number: "96", unit: "题", note: "独立正确 72%" },
  { label: "复习", number: "31", unit: "张", note: "积压 6 张" },
  { label: "连续", number: "6", unit: "天", note: "历史最佳 11 天" },
];

async function openBoard({ page, theme }) {
  // Wait for at least one root, then fail with diagnostics if the desk is not unique.
  await page.waitForSelector("#pinkie-study-desk", { timeout: 30_000 });
  const roots = await page.evaluate(() => {
    const nodes = [...document.querySelectorAll("#pinkie-study-desk")];
    return {
      count: nodes.length,
      parents: nodes.map((n) => `${n.parentElement?.tagName}#${n.parentElement?.id || ""}`),
      htmlLen: nodes.map((n) => n.outerHTML.length),
      scripts: [...document.querySelectorAll("script[src],link[href]")]
        .map((n) => n.getAttribute("src") || n.getAttribute("href") || "")
        .filter((u) => /laolao-(study|learning)|study-desk/.test(u))
        .slice(0, 20),
      legacyGlobals: Object.keys(window).filter((k) => /pinkieStudyDesk|StudyDesk/.test(k)),
    };
  });
  assert.equal(roots.count, 1, `single native desk root; diagnostics=${JSON.stringify(roots)}`);
  const desk = page.locator("#pinkie-study-desk");
  await desk.waitFor({ timeout: 30_000 });
  // Baseline of window.__* globals is taken once the native shell exists and before
  // the board is opened, so other bundle globals are not counted as new.
  const baseline = await page.evaluate(() => Object.keys(window).filter((k) => k.startsWith("__")));
  await page.locator('#pinkie-study-desk [data-go="board"]').first().click();
  await page.locator("#pinkie-study-desk .b-metric").first().waitFor({ timeout: 30_000 });
  assert.equal(
    await page.locator("#pinkie-study-desk .b-metric").count(),
    4,
    "board shows four metrics",
  );
  // The board must be drawn natively, with real values (counters animate up).
  for (const [index, want] of EXPECTED_METRICS.entries()) {
    const metric = page.locator("#pinkie-study-desk .b-metric").nth(index);
    await page.waitForFunction(
      ({ at, number }) => {
        const nodes = document.querySelectorAll("#pinkie-study-desk .b-metric");
        return nodes[at]?.querySelector(".b-counter")?.textContent?.trim() === number;
      },
      { at: index, number: want.number },
      { timeout: 15_000 },
    );
    assert.equal((await metric.locator("small").first().textContent())?.trim(), want.label);
    assert.equal((await metric.locator(".b-unit").textContent())?.trim(), want.unit);
    assert.equal((await metric.locator(".b-delta").textContent())?.trim(), want.note);
  }
  // Laid out by cle-core: laolao-study-desk-board.css is blanked, so the metric grid
  // must come from study-desk-core.css (#pinkie-study-desk .b-metrics).
  assert.equal(
    await page
      .locator("#pinkie-study-desk .b-metrics")
      .evaluate((n) => getComputedStyle(n).display),
    "grid",
    ".b-metrics must be laid out by study-desk-core.css",
  );
  // Legacy host/board must not have run and their script tags are stripped. The
  // <link> tags stay in the HTML (only their responses are blanked), so they are not counted.
  assert.equal(await page.locator("#pinkie-study-desk").count(), 1, "single native desk root");
  const legacy = await page.evaluate(
    () =>
      document.querySelectorAll("[id^='laolao-study-desk'], script[src*='laolao-study-desk']")
        .length,
  );
  assert.equal(legacy, 0, "legacy laolao-study-desk DOM / script tags must not be present");
  const added = await page.evaluate(
    (known) =>
      Object.keys(window)
        .filter((k) => k.startsWith("__"))
        .filter((k) => !known.includes(k)),
    baseline,
  );
  assert.deepEqual(added, [], "opening the board must not publish window.__* globals");
  const want = theme === "dark" ? "night" : "day";
  await page.waitForFunction(
    (expected) => document.querySelector("#pinkie-study-desk")?.dataset.theme === expected,
    want,
    { timeout: 15_000 },
  );
}

await captureShots({
  name: "n15-board",
  route: "chat",
  scenario,
  prepare: stubLegacyInjection,
  setup: openBoard,
  // Learning mode hides #laolao-session-manager; the native desk root is the landmark.
  ready: "#pinkie-study-desk",
});
