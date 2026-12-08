// Run with: node --import tsx tools/pr-shots/k6-session-board-data.mjs --out shots
// K6: live session-board data instance window.Pinkie.sessionBoard
// (ported from laolao-session-board-data.js, now installed from main.ts via
// session-board-data-boot.ts).
//
// Legacy injection blocked (17:32 rule): every request for
//   laolao-session-board-data.js
// is answered with an empty 200, so window.Pinkie.sessionBoard in the shot is
// the cle-core instance. The script fails unless the file was requested and
// blocked, unless every injection method (view/subscribe/start/stop/open/usage)
// is present, and unless start() + view() read the mocked running sessions
// through the sidebar gateway in the real browser. At 1440 the shot then clicks
// the one visible 在跑 2 pill (the native .pk-sb-pill[data-native], which the
// legacy laolao-session-board.js yields to since #731) and waits for 编译内核 /
// 跑单测 in its slide-out panel. The sidebar is collapsed at 820, so that width
// only proves the page is unchanged.
import { captureShots } from "./lib.mjs";

const now = Date.now();
const sessionKey = "agent:main:board-data:current";
const BLOCKED = "laolao-session-board-data.js";
const BLOCKED_RE = /\/laolao-session-board-data\.js(?:\?|$)/;
const API = ["view", "subscribe", "start", "stop", "open", "usage"];
const SIDEBAR_KEY = "__laolaoSidebar";
const RUNNING = [
  ["agent:main:board-data:build", "编译内核"],
  ["agent:main:board-data:tests", "跑单测"],
];

const scenario = {
  assistantName: "Pinkie",
  sessionKey,
  models: [{ provider: "openai", id: "gpt-5.5", name: "GPT-5.5" }],
  historyMessages: [
    {
      role: "user",
      content: [{ type: "text", text: "两个任务都开跑了吗？" }],
      timestamp: now - 60_000,
    },
    {
      role: "assistant",
      model: "gpt-5.5",
      provider: "openai",
      content: [{ type: "text", text: "都在跑，跑完告诉你。" }],
      stopReason: "stop",
      timestamp: now - 50_000,
    },
  ],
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
    "sessions.usage": { cost: 0.42 },
    "sessions.list": {
      count: 3,
      defaults: { model: "gpt-5.5", modelProvider: "openai", contextTokens: null },
      path: "",
      ts: now,
      sessions: [
        {
          key: sessionKey,
          agentId: "main",
          kind: "direct",
          label: "当前对话",
          displayName: "当前对话",
          model: "gpt-5.5",
          modelProvider: "openai",
          lastMessagePreview: "都在跑，跑完告诉你。",
          updatedAt: now,
        },
        {
          key: "agent:main:board-data:build",
          agentId: "main",
          kind: "direct",
          label: "编译内核",
          displayName: "编译内核",
          hasActiveRun: true,
          status: "running",
          updatedAt: now - 20_000,
        },
        {
          key: "agent:main:board-data:tests",
          agentId: "main",
          kind: "direct",
          label: "跑单测",
          displayName: "跑单测",
          hasActiveRun: true,
          status: "running",
          updatedAt: now - 40_000,
        },
      ],
    },
  },
};

await captureShots({
  name: "k6-session-board-data",
  route: "chat",
  scenario,
  widths: [1440, 820],
  async setup({ page, width }) {
    const blocked = new Set();
    await page.route(BLOCKED_RE, (route) => {
      blocked.add(new URL(route.request().url()).pathname.split("/").pop());
      return route.fulfill({ status: 200, contentType: "text/javascript", body: "" });
    });
    await page.reload();
    await page
      .getByText("都在跑，跑完告诉你。", { exact: true })
      .first()
      .waitFor({ timeout: 30_000 });

    if (!blocked.has(BLOCKED)) {
      throw new Error(`legacy injection not requested/blocked: ${BLOCKED}`);
    }
    const missing = await page.evaluate(
      (names) => names.filter((n) => typeof globalThis.Pinkie?.sessionBoard?.[n] !== "function"),
      API,
    );
    if (missing.length) {
      throw new Error(`Pinkie.sessionBoard missing methods: ${missing.join(", ")}`);
    }

    // The board reads the gateway lazily through the sidebar; wait until it is wired.
    await page.waitForFunction(
      (key) => typeof globalThis[key]?.gwRequest === "function",
      SIDEBAR_KEY,
      { timeout: 30_000 },
    );
    const live = await page.evaluate(async () => {
      const board = globalThis.Pinkie.sessionBoard;
      const seen = [];
      const off = board.subscribe((v) => seen.push(v.running));
      try {
        await board.start();
        const v = board.view();
        return { running: v.running, keys: v.rows.map((r) => r.key), notified: seen.length };
      } finally {
        off();
        board.stop();
      }
    });
    if (
      live.running !== 2 ||
      !RUNNING.every(([key]) => live.keys.includes(key)) ||
      live.notified < 1
    ) {
      throw new Error(`Pinkie.sessionBoard view() not live: ${JSON.stringify(live)}`);
    }
    if (width < 900) {
      return;
    }

    // Since #731 the native board owns the 在跑 pill and the legacy injection draws
    // nothing (its sessionBoardUi.open() returns false), so click the real pill. Its
    // "●" is a ::before, so the text is just "在跑 N". Exactly one may be visible.
    await page.locator("#laolao-splash").waitFor({ state: "hidden", timeout: 30_000 });
    const pill = page.locator('button.pk-sb-pill[data-native="1"]').filter({ hasText: /在跑\s*2/ });
    await pill.waitFor({ state: "visible", timeout: 30_000 });
    const pills = await page
      .locator("button.pk-sb-pill:visible")
      .filter({ hasText: "在跑" })
      .count();
    if (pills !== 1) {
      throw new Error(`expected exactly 1 visible 在跑 pill, found ${pills}`);
    }
    await pill.click();
    const panel = page.locator('.pk-sb-panel-host[data-native="1"] > section.pk-sb-panel');
    await panel.waitFor({ state: "visible", timeout: 30_000 });
    for (const [key, label] of RUNNING) {
      await panel
        .locator(`.pk-sb-row[data-sb-key="${key}"]`)
        .filter({ hasText: label })
        .waitFor({ timeout: 30_000 });
    }
  },
});
