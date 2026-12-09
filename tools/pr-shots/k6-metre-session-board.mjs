// Run with: node --import tsx tools/pr-shots/k6-metre-session-board.mjs --out shots
// K6: Metre「全部会话」block in the 总谱 board, styled only by cle-core's
// ui/src/styles/chat/session-board.css (ported from laolao-metre-session-board.css).
//
// Pinkie mode only: the 总谱 host (laolao-metre-board.js) is still an injection.
// Legacy injection blocked: every request for laolao-metre-session-board.css is
// answered with an empty 200, and the script fails unless it was requested.
// 13 running sessions overflow the 12 visible rows (.pk-sb-fold), and the
// current session's 11 subagents overflow the 10 shown children
// (.pk-sb-kid-more); computed styles of both, the child rows and the detail
// row are asserted before the shot.
import assert from "node:assert/strict";
import { captureShots } from "./lib.mjs";

const now = Date.now();
const sessionKey = "agent:metre:board:current";
const BLOCKED_RE = /\/laolao-metre-session-board\.css(\?|$)/;
// Global the 总谱 injection publishes (SESSION_BOARD_METRE_HOST_KEY in session-board-controller.ts).
const HOST_KEY = "__pinkieMetreBoard";
let blockedCss = 0;

const running = (key, label, startedAt, extra = {}) => ({
  key,
  agentId: "metre",
  kind: "direct",
  label,
  displayName: label,
  hasActiveRun: true,
  status: "running",
  startedAt,
  updatedAt: now - 2000,
  model: "gpt-5.5",
  ...extra,
});

const sessions = [
  running(sessionKey, "整理周报", now - 40 * 60_000, { totalTokens: 52000, contextTokens: 128000 }),
  ...Array.from({ length: 12 }, (_, i) =>
    running(`agent:metre:board:part-${i + 1}`, `声部 ${i + 1}`, now - (30 - i) * 60_000),
  ),
  ...Array.from({ length: 11 }, (_, i) =>
    running(`agent:metre:subagent:kid-${i + 1}`, `分身 ${i + 1}`, now - (20 - i) * 60_000, {
      kind: "subagent",
      spawnedBy: sessionKey,
    }),
  ),
];

const scenario = {
  assistantName: "Pinkie",
  sessionKey,
  models: [{ provider: "openai", id: "gpt-5.5", name: "GPT-5.5" }],
  historyMessages: [
    { role: "user", content: [{ type: "text", text: "把周报整理一下。" }], timestamp: now - 9000 },
    {
      role: "assistant",
      model: "gpt-5.5",
      provider: "openai",
      content: [{ type: "text", text: "正在分给几个分身一起整理。" }],
      stopReason: "stop",
      timestamp: now - 8000,
    },
  ],
  methodResponses: {
    "skills.status": {
      workspaceDir: "/mock/workspace",
      managedSkillsDir: "/mock/skills",
      skills: [],
    },
    // The mode switcher derives Metre from agent:metre:* keys, and metre-lock
    // would send a locked Metre back to chat.
    "pinkie.guard.metreStatus": { locked: false, required: false, unlocked: true },
    "pinkie.session.lineage": { children: {}, states: {}, away: {} },
    "pinkie.session.title.metadata": { rows: {} },
    "exec.approval.list": { approvals: [] },
    "plugin.approval.list": { approvals: [] },
    "sessions.usage": { cost: 0.42 },
    "sessions.list": {
      count: sessions.length,
      defaults: { model: "gpt-5.5", modelProvider: "openai", contextTokens: null },
      path: "",
      ts: now,
      sessions,
    },
  },
};

const styleOf = (locator, props) =>
  locator.evaluate((el, names) => {
    const cs = getComputedStyle(el);
    return Object.fromEntries(names.map((name) => [name, cs.getPropertyValue(name)]));
  }, props);

await captureShots({
  name: "k6-metre-session-board",
  route: "chat",
  scenario,
  widths: [1440, 820],
  async prepare({ page }) {
    blockedCss = 0;
    await page.route(BLOCKED_RE, (route) => {
      blockedCss += 1;
      return route.fulfill({ status: 200, contentType: "text/css", body: "" });
    });
  },
  async setup({ page }) {
    // captureShots seeds project mode; this init script runs after it, so the
    // next load boots straight into Metre (the only mode with the 总谱 board).
    await page.addInitScript(() => {
      localStorage.setItem("laolao:active-mode", "metre");
      localStorage.setItem("laolao.workspaceMode.v1", "metre");
      const markMetre = () => document.documentElement?.setAttribute("data-laolao-mode", "metre");
      markMetre();
      document.addEventListener("readystatechange", () => {
        if (document.readyState === "interactive") {
          markMetre();
        }
      });
    });
    await page.goto(new URL(`chat?session=${encodeURIComponent(sessionKey)}`, page.url()).href);
    await page.locator('html[data-laolao-mode="metre"]').waitFor({ state: "attached" });
    await page.getByText("正在分给几个分身一起整理。", { exact: true }).first().waitFor({
      timeout: 30_000,
    });
    assert.ok(blockedCss >= 1, "laolao-metre-session-board.css was not requested/blocked");

    await page.waitForFunction((key) => typeof globalThis[key]?.open === "function", HOST_KEY, {
      timeout: 30_000,
    });
    assert.equal(await page.evaluate((key) => globalThis[key].open("all"), HOST_KEY), true);
    const block = page.locator("[data-metre-board] .pk-sb-metre");
    await block.locator(".pk-sb-row").first().waitFor({ timeout: 30_000 });

    const fold = block.locator(".pk-sb-fold");
    await fold.filter({ hasText: "还有 1 个在跑" }).waitFor();
    const indented = {
      "list-style-type": "none",
      "margin-left": "0px",
      "padding-top": "6px",
      "padding-left": "30px",
      "font-size": "12px",
      "border-bottom-width": "1px",
    };
    assert.deepEqual(await styleOf(fold, Object.keys(indented)), indented);

    await block.locator(`[data-sb-kids="${sessionKey}"]`).click();
    const kidMore = block.locator(".pk-sb-kid-more");
    await kidMore.filter({ hasText: "还有 1 个" }).waitFor();
    assert.deepEqual(await styleOf(kidMore, Object.keys(indented)), indented);
    assert.equal(await block.locator(".pk-sb-row.is-child").count(), 10);
    assert.deepEqual(
      await styleOf(block.locator(".pk-sb-row.is-child").first(), ["margin-left", "padding-left"]),
      { "margin-left": "0px", "padding-left": "24px" },
    );

    await block.locator(`.pk-sb-row[data-sb-key="${sessionKey}"] [data-sb-expand]`).click();
    const detail = block.locator(".pk-sb-detail-row");
    await detail.waitFor();
    assert.deepEqual(
      await styleOf(detail, ["list-style-type", "margin-left", "padding-left", "padding-bottom"]),
      {
        "list-style-type": "none",
        "margin-left": "0px",
        "padding-left": "30px",
        "padding-bottom": "10px",
      },
    );

    // Inside a board ≤ 720px wide the row drops to the narrow 5-track grid.
    const boardWidth = await page.locator(".pk-metre-board").evaluate((el) => el.clientWidth);
    const row = block.locator(`.pk-sb-row[data-sb-key="${sessionKey}"]`);
    const { "grid-template-columns": tracks, "font-size": fontSize } = await styleOf(row, [
      "grid-template-columns",
      "font-size",
    ]);
    assert.equal(fontSize, "13px");
    assert.equal(tracks.trim().split(/\s+/).length, boardWidth <= 720 ? 5 : 7, tracks);

    await kidMore.scrollIntoViewIfNeeded();
  },
});
