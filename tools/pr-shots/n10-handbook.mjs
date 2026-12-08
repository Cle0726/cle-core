// Run with: node --import tsx tools/pr-shots/n10-handbook.mjs --out shots
// N10 handbook: month / clippings / entry views mounted by the native study-desk host
// (ui/src/lib/study-desk/study-desk.ts + study-desk/handbook.ts). Pinkie mode, 1440 / 820,
// day / night. The installed Pinkie bundle still ships the legacy injections, so before
// navigation these are answered 200 with an empty body (they are what this PR retires):
//   laolao-study-desk.js/.css, laolao-study-desk-split*.js/.css, laolao-study-desk-handbook.js/.css
import assert from "node:assert/strict";
import { captureShots } from "./lib.mjs";

const PINKIE = (process.env.SHOTS_MODE || "pinkie") === "pinkie";
// HB_VIEW=month|clippings picks which view the captured frame ends on (default clippings);
// the name suffix keeps the two sets of shots apart.
const VIEW = process.env.HB_VIEW === "month" ? "month" : "clippings";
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
    "pinkie.learning.desk.today": {
      focus: { title: "今日练习" },
      almanac: { protagonist: { tape: "mint" } },
      streak: { current: 3 },
    },
    "pinkie.learning.desk.month": { days: [], month: "2026-12" },
    "pinkie.learning.desk.clippings.saved": {
      clips: [
        {
          url: "https://example.com/a",
          title: "一篇收藏的报道",
          source: "示例",
          at: 1765000000000,
        },
      ],
    },
    "pinkie.learning.ref.resolve": {
      cards: [{ ok: true, kind: "point", title: "示例词条", detail: "详情", status: "已收" }],
    },
  },
};

async function stubLegacyInjection({ page }) {
  if (!PINKIE) {
    return;
  }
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

async function exerciseHandbook({ page }) {
  if (!PINKIE) {
    return;
  }
  const desk = page.locator("#pinkie-study-desk");
  await desk.waitFor({ timeout: 30_000 });
  // Production wiring: the kit must reach the handbook, never the "connecting" hint.
  const link = desk.locator(".pk-month-link");
  await link.waitFor({ timeout: 30_000 });
  await link.click();
  await desk.locator("[data-view=month], .pk-month").first().waitFor({ timeout: 30_000 });
  assert.equal(await desk.getByText("手账正在连接").count(), 0, "deskKit must be wired in boot");
  if (VIEW === "month") {
    return;
  }
  await desk.getByRole("button", { name: "回今日" }).first().click();
  await desk.getByRole("button", { name: "剪报本" }).first().click();
  await desk.getByText("一篇收藏的报道").waitFor({ timeout: 30_000 });
  assert.equal(await desk.getByText("手账正在连接").count(), 0);
  // entry has no product entry point yet (nothing calls go("entry", { ref })): not faked here.
  assert.equal(await desk.getByText("词条", { exact: true }).count(), 0, "entry title is 手账条目");
}

await captureShots({
  name: `n10-handbook-${VIEW}`,
  route: "chat",
  scenario,
  prepare: stubLegacyInjection,
  setup: exerciseHandbook,
});
