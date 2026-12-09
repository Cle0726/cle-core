// Run with: node --import tsx tools/pr-shots/n10-stage-layout.mjs --out shots
// N10 stage header: the native study-desk host renders the stage top bar
// (legacy laolao-study-desk.js stageHeader: back, crumb, question number,
// progress segments, clock, mode bar). The installed Pinkie bundle still ships
// the legacy injection, so the files the N10 host retires are answered with 200
// and an empty body and the legacy <script> tag is stripped from the HTML.
// Shots: Pinkie mode, 1440 / 820, day / night, with a practice set running.
import assert from "node:assert/strict";
import { captureShots } from "./lib.mjs";

if ((process.env.SHOTS_MODE || "pinkie") !== "pinkie") {
  throw new Error("n10-stage-layout.mjs needs SHOTS_MODE=pinkie");
}

const SESSION_KEY = "agent:learning:main";
const SET = {
  setId: "set-shot",
  title: "二次函数 · 顶点",
  questions: [
    {
      id: "q1",
      q: "抛物线 y = x² − 4x + 3 的顶点坐标是？",
      o: ["(2, −1)", "(−2, 1)", "(2, 1)", "(4, 3)"],
      k: "math",
      kind: "single",
    },
    {
      id: "q2",
      q: "y = 2(x − 1)² + 5 的最小值是？",
      o: ["1", "2", "5", "7"],
      k: "math",
      kind: "single",
    },
    {
      id: "q3",
      q: "y = −x² + 6x 的对称轴是？",
      o: ["x = 3", "x = −3", "x = 6", "x = 0"],
      k: "math",
      kind: "single",
    },
  ],
};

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
    "pinkie.learning.desk.set": SET,
  },
};

async function stubLegacyInjection({ page }) {
  await page.route(/\/laolao-study-desk[^/]*\.js(\?.*)?$/, (route) =>
    route.fulfill({ status: 200, contentType: "text/javascript", body: "" }),
  );
  await page.route(/\/laolao-study-desk[^/]*\.css(\?.*)?$/, (route) =>
    route.fulfill({ status: 200, contentType: "text/css", body: "" }),
  );
  // The legacy <script src*="/laolao-study-desk.js"> tag would make the native
  // host yield; strip it from the document HTML.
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
  });
}

async function inViewport(locator, label) {
  const box = await locator.boundingBox();
  assert.ok(box, `${label} has no box`);
  const vp = locator.page().viewportSize();
  assert.ok(
    box.x >= 0 &&
      box.y >= 0 &&
      box.x + box.width <= vp.width + 1 &&
      box.y + box.height <= vp.height + 1,
    `${label} is outside the viewport: ${JSON.stringify(box)}`,
  );
}

async function openStage({ page }) {
  const desk = page.locator("#pinkie-study-desk");
  await desk.waitFor({ timeout: 30_000 });
  assert.equal(
    await page.evaluate(() => document.querySelector('script[src*="laolao-study-desk"]') === null),
    true,
    "legacy laolao-study-desk script tag must be stripped",
  );
  assert.equal(
    await page.evaluate(() => Object.hasOwn(window, "__pinkieStudyDesk")),
    false,
    "legacy window.__pinkieStudyDesk must stay absent",
  );

  await desk.locator('.rail-nav [data-go="stage"]').click();
  const stage = desk.locator('section.view[data-view="stage"]').last();
  await stage.locator("header.s-top").waitFor({ state: "visible", timeout: 15_000 });
  await stage.locator("button.confirm", { hasText: "开始练习" }).click();

  const top = stage.locator(":scope > header.s-top");
  // The number is only painted in the two-page spread: legacy panes.css hides it in
  // the single-page layout (`#pinkie-study-desk.pk-ink .s-number{display:none}`,
  // re-shown under `:not([data-pages="1"])`), and cle-core copies that rule verbatim.
  // So wait for the element, then assert it is hidden exactly when the desk is single-page.
  const number = top.locator(".s-number");
  await number.waitFor({ state: "attached", timeout: 15_000 });
  assert.equal((await top.locator(".crumb").textContent())?.trim(), `舞台 · ${SET.title}`);
  assert.equal((await number.textContent())?.trim(), "第 1 题");
  const singlePage = await desk.evaluate((node) => node.dataset.pages === "1");
  assert.equal(
    await number.isVisible(),
    !singlePage,
    `question number visibility must follow the page count (data-pages=${singlePage ? "1" : "n"})`,
  );
  assert.equal(await top.locator(".segs i").count(), SET.questions.length);
  assert.match((await top.locator(".clock").textContent()) ?? "", /^\d{2}:\d{2}$/);
  assert.deepEqual(
    await top.locator(".modes button").evaluateAll((nodes) => nodes.map((n) => n.dataset.mode)),
    ["practice", "flashcard", "experiment", "mock"],
  );
  assert.equal(
    await top.locator('.modes [data-mode="practice"]').evaluate((n) => n.classList.contains("on")),
    true,
    "practice must be the active mode while a set runs",
  );
  await inViewport(top, "stage header");

  // Narrow widths may fold the mode bar behind 「模式」; open it so the shot shows the bar.
  const practice = top.locator('.modes [data-mode="practice"]');
  if (!(await practice.isVisible())) {
    await top.locator("button.s-mode-toggle").click();
    await practice.waitFor({ state: "visible", timeout: 5_000 });
  }
  await inViewport(practice, "practice mode button");
  // Question body renders under the header.
  await stage.locator(".q-text").waitFor({ state: "visible" });

  const column = stage.locator(":scope > .qcol");
  const question = column.locator(".q-text");
  const options = column.locator(".opts .opt");
  const submit = column.locator(".confirm-answer");
  assert.equal(await options.count(), 4);
  const columnBox = await column.boundingBox();
  const questionBox = await question.boundingBox();
  const submitBox = await submit.boundingBox();
  assert.ok(columnBox && questionBox && submitBox, "question layout must be visible");
  const boxes = [];
  for (const option of await options.all()) {
    const box = await option.boundingBox();
    assert.ok(box && box.width >= columnBox.width * 0.4, "option must fill a two-column cell");
    const text = await option.evaluate((node) => {
      const style = getComputedStyle(node);
      const range = document.createRange();
      range.selectNodeContents(node);
      return {
        height: range.getBoundingClientRect().height,
        lineHeight: Number.parseFloat(style.lineHeight) || Number.parseFloat(style.fontSize) * 1.2,
      };
    });
    assert.ok(text.height <= text.lineHeight * 1.5, "option text must be a single line");
    boxes.push(box);
  }
  assert.ok(
    boxes[1].x > boxes[0].x && Math.abs(boxes[1].y - boxes[0].y) < 1,
    "options must have two columns",
  );
  assert.ok(questionBox.y + questionBox.height <= boxes[0].y, "stem must precede options");
  assert.ok(
    submitBox.y >= Math.max(...boxes.map((box) => box.y + box.height)),
    "submit must follow options",
  );

  // Learning surface: no explanatory copy added by this header.
  assert.equal(
    await top.locator("[data-explain], .metre-hint, p").count(),
    0,
    "stage header must carry no explanatory text",
  );
}

await captureShots({
  name: "n10-stage-layout",
  route: "chat",
  // Learning mode hides the default sidebar session list; the native study desk is our landmark.
  ready: "#pinkie-study-desk",
  scenario,
  prepare: stubLegacyInjection,
  setup: openStage,
});
