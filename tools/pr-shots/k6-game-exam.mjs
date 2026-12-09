// K6 game-exam: native window.__pinkieGameExam (ui/src/pages/chat/game-exam-boot.ts on top of
// lib/study-game-modes/exam.ts, styles in ui/src/styles/study-game-exam.css) replacing
// super-pinkie ui/injections/laolao-game-exam.js + laolao-game-exam.css.
// Shot: the study desk switched to the 考场 view (gameexam) — Babel Beast card, paper shelf
// (real papers left, simulated papers right) — in Pinkie mode, 1440 / 820, day / night.
//
// Legacy injection blocked in pinkie mode (coordinator rule for K6 migrations):
//   - laolao-game-exam.js
//   - laolao-game-exam.css
// answered with an empty 200 before navigation; pinkie mode asserts both were requested and
// blocked. The study desk and game HUD are still injected (N10 #532 not merged), so the native
// view registers with the live window.__pinkieStudyDesk.
import { captureShots } from "./lib.mjs";

const EXAM_KEY = "__pinkieGameExam";
const DESK_KEY = "__pinkieStudyDesk";
const LEGACY = /\/laolao-game-exam\.(js|css)(?:\?|$)/;
const SESSION_KEY = "agent:learning:main";
const state = new WeakMap();

const section = (id, title, points, timeMin, notes) => ({
  id,
  title,
  points,
  timeMin,
  parts: notes.map((note) => ({ note })),
});

const scenario = {
  assistantName: "Pinkie",
  sessionKey: SESSION_KEY,
  historyMessages: [],
  methodResponses: {
    "pinkie.session.lineage": { children: {}, states: {}, away: {} },
    "pinkie.session.title.metadata": { rows: {} },
    "exec.approval.list": { approvals: [] },
    "plugin.approval.list": { approvals: [] },
    "pinkie.learning.game.state": { boss: { exam: "pretco-b" }, forms: [] },
    "pinkie.learning.game.forms.list": { forms: [] },
    "pinkie.learning.game.awards.pending": { awards: [] },
    "pinkie.learning.game.boss.state": {
      phase: "normal",
      name: "巴别兽",
      hpPercent: 62,
      daysLeft: 12,
      gap: 8.5,
      bestPredicted: 51.5,
      examDate: "2026-12-20",
    },
    "pinkie.learning.game.exam.papers": {
      papers: [
        {
          paperId: "sim-3",
          title: "仿真卷 · 第 3 套",
          kind: "sim",
          attempts: 1,
          best: 54,
          status: "ready",
        },
        { paperId: "sim-4", title: "仿真卷 · 第 4 套", kind: "sim", attempts: 0, status: "ready" },
      ],
      real: [
        {
          paperId: "real-2024-12",
          title: "2024 年 12 月真题",
          kind: "real",
          year: 2024,
          month: 12,
          audio: true,
          status: "ready",
        },
        {
          paperId: "real-2024-06",
          title: "2024 年 6 月真题",
          kind: "real",
          year: 2024,
          month: 6,
          audio: true,
          attempts: 1,
          best: 58,
          status: "ready",
        },
        { paperId: "mock-1", title: "官方模拟卷 一", kind: "mock", status: "ready" },
      ],
      realStatus: { state: "ready", found: 3, ready: 3, mounted: true },
      format: {
        sections: [
          section("listening", "听力", 15, 15, ["对话", "短文"]),
          section("vocab", "词汇与结构", 15, 15, ["选择", "填空"]),
          section("reading", "阅读", 40, 40, ["四篇"]),
          section("translation", "翻译", 15, 15, ["英译汉"]),
          section("writing", "写作", 15, 25, ["应用文"]),
        ],
      },
    },
  },
};

async function prepare({ page, pinkie }) {
  const blocked = [];
  state.set(page, { blocked, pinkie });
  await page.route(LEGACY, (route) => {
    const url = route.request().url();
    blocked.push(url);
    return route.fulfill({
      status: 200,
      contentType: url.includes(".css") ? "text/css" : "text/javascript",
      body: "",
    });
  });
  await page.addInitScript(() => {
    localStorage.setItem("laolao:active-mode", "learning");
    localStorage.setItem("laolao.workspaceMode.v1", "learning");
  });
}

async function setup({ page }) {
  const st = state.get(page);
  await page.waitForFunction((key) => Object.hasOwn(window, key), EXAM_KEY, { timeout: 30000 });
  if (st?.pinkie) {
    await page.locator("#pinkie-study-desk").waitFor({ timeout: 30000 });
    await page.waitForFunction((key) => typeof window[key]?.go === "function", DESK_KEY, {
      timeout: 30000,
    });
    await page.evaluate((key) => window[key].go("gameexam"), DESK_KEY);
    await page.locator("#pinkie-study-desk .pke-bosscard").waitFor({ timeout: 30000 });
    await page.locator("#pinkie-study-desk .pke-prow").first().waitFor({ timeout: 30000 });
  }
  const report = await page.evaluate((key) => {
    const desc = Object.getOwnPropertyDescriptor(window, key);
    const api = window[key];
    const rules = (sheet) => {
      try {
        return [...sheet.cssRules];
      } catch {
        return [];
      }
    };
    return {
      // The native bridge is an accessor; the injection assigned a plain data property.
      native: typeof desc?.get === "function" && Object.isFrozen(api),
      keys: api ? Object.keys(api).toSorted() : [],
      // The stubbed legacy <link> stays in document.styleSheets with an empty body, so only a
      // legacy sheet that actually carries rules counts.
      legacyCss: [...document.styleSheets].some((s) => {
        if (!/laolao-game-exam\.css/.test(s.href || "")) {
          return false;
        }
        try {
          return s.cssRules.length > 0;
        } catch {
          return true;
        }
      }),
      nativeCss: [...document.styleSheets].some((s) =>
        rules(s).some((r) => (r.selectorText || "").includes(".pke-bosscard")),
      ),
      papers: document.querySelectorAll("#pinkie-study-desk .pke-prow").length,
    };
  }, EXAM_KEY);
  console.log("[game-exam] legacy injection blocked", st);
  console.log("[game-exam] boot", report);
  const want = ["bossSettle", "report", "tts"];
  if (
    !report.native ||
    report.keys.join(",") !== want.join(",") ||
    report.legacyCss ||
    !report.nativeCss
  ) {
    throw new Error(`window.__pinkieGameExam is not the native boot: ${JSON.stringify(report)}`);
  }
  for (const ext of ["js", "css"]) {
    const file = `laolao-game-exam.${ext}`;
    if (st?.pinkie && !st.blocked.some((url) => new URL(url).pathname.endsWith(file))) {
      throw new Error(`pinkie mode: ${file} was never requested, so it was not blocked`);
    }
  }
  if (st?.pinkie && report.papers < 1) {
    throw new Error(`expected the exam lobby paper shelf, got ${JSON.stringify(report)}`);
  }
}

await captureShots({
  name: "k6-game-exam",
  // lib.mjs only accepts [a-zA-Z0-9/_-] routes; the session comes from scenario.sessionKey.
  route: "chat",
  scenario,
  prepare,
  // learning mode hides #laolao-session-manager; the study desk is the landmark.
  ready: "#pinkie-study-desk",
  setup,
});
