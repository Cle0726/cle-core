// K6 metre-engine (2/3): the engine stage — a Metre session handed to Claude
// Code, drawn by cle-core (ui/src/lib/metre-engine/metre-engine-stage.ts)
// instead of laolao-metre-engine.js: your message, folded thinking, a command
// and an edit row, the reply, an open approval card, the C.le. status line
// (等你确认) and the controls row (engine / level / plan chips, 等你, 改动, ···).
//
// Legacy injection blocked: every request for
//   laolao-metre-engine.js   (answered with `document.currentScript?.remove();`,
//                             so its own <script> tag leaves the page too —
//                             the native layer stands down while that tag exists)
//   laolao-metre-engine.css  (answered with an empty 200)
// The script fails unless both files were requested and blocked, no legacy
// <script> tag is left, exactly one stage covers .chat-main with
// html[data-pk-engine="on"], every summary item is drawn exactly once, and the
// session's own timeline under the stage is hidden.
import { captureShots } from "./lib.mjs";

const now = Date.now();
const iso = (ms) => new Date(now - ms).toISOString();
const sessionKey = "agent:metre:dashboard:current";
const BLOCKED = ["laolao-metre-engine.js", "laolao-metre-engine.css"];
const BLOCKED_RE = /\/laolao-metre-engine\.(js|css)(?:\?|$)/;

const catalog = {
  enabled: true,
  running: true,
  source: "live",
  engines: [
    {
      id: "claudeAgent",
      name: "Claude Code",
      state: "ready",
      plan: "Claude Max",
      models: [{ slug: "claude-sonnet-5-5", name: "Sonnet 5.5", isDefault: true }],
    },
  ],
  levels: [
    { id: "full-access", name: "全放手" },
    { id: "approval-required", name: "每步都问" },
  ],
};

const items = [
  { id: "i1", kind: "you", text: "把登录页的表单校验补上，再跑一下测试。" },
  {
    id: "i2",
    kind: "thinking",
    text: "先看 login-form.ts 现在怎么校验，再补邮箱和密码长度。",
    startedAt: iso(70_000),
    completedAt: iso(64_000),
  },
  {
    id: "i3",
    kind: "command",
    status: "completed",
    command: "rg -n validate src/login",
    output: "src/login/login-form.ts:12: validate()",
    exitCode: 0,
  },
  {
    id: "i4",
    kind: "edit",
    status: "completed",
    file: "/work/app/src/login/login-form.ts",
    additions: 18,
    deletions: 3,
  },
  {
    id: "i5",
    kind: "reply",
    text: "校验补好了：\n\n- 邮箱格式\n- 密码至少 8 位\n\n接下来跑 `pnpm test`。",
  },
  {
    id: "i6",
    kind: "approval",
    open: true,
    requestId: "r1",
    requestKind: "command",
    prompt: "pnpm test src/login",
  },
];

const view = {
  pref: {
    engine: "claudeAgent",
    model: "claude-sonnet-5-5",
    level: "approval-required",
    folder: "/work/app",
    threadId: "thread-1",
  },
  summary: {
    status: "waiting",
    pending: [{ requestId: "r1" }],
    runStartedAt: iso(72_000),
    items,
    changes: [{ file: "/work/app/src/login/login-form.ts", additions: 18, deletions: 3 }],
    thread: { title: "登录页表单校验", engine: "claudeAgent", engineName: "Claude Code" },
  },
};

const scenario = {
  assistantName: "Pinkie",
  sessionKey,
  models: [{ provider: "openai", id: "gpt-5.5", name: "GPT-5.5" }],
  historyMessages: [
    {
      role: "user",
      content: [{ type: "text", text: "METRE-OWN-TIMELINE" }],
      timestamp: now - 130_000,
    },
  ],
  methodResponses: {
    "skills.status": {
      workspaceDir: "/mock/workspace",
      managedSkillsDir: "/mock/skills",
      skills: [],
    },
    "pinkie.guard.metreStatus": { locked: false, required: false, unlocked: true },
    "pinkie.session.lineage": { children: {}, states: {}, away: {} },
    "pinkie.session.title.metadata": { rows: {} },
    "pinkie.engines.catalog": catalog,
    "pinkie.engines.players": { players: [], roles: [] },
    "pinkie.engines.session": view,
    "pinkie.engines.status": { enabled: true },
    "pinkie.engines.sessions": {
      sessions: {
        [sessionKey]: { name: "Claude Code", modelName: "Sonnet 5.5", status: "waiting" },
      },
    },
    "sessions.list": {
      count: 1,
      defaults: { model: "gpt-5.5", modelProvider: "openai", contextTokens: null },
      path: "",
      ts: now,
      sessions: [
        {
          key: sessionKey,
          agentId: "metre",
          kind: "direct",
          label: "表单校验",
          displayName: "表单校验",
          model: "gpt-5.5",
          modelProvider: "openai",
          updatedAt: now,
        },
      ],
    },
  },
};

await captureShots({
  name: "k6-metre-engine-stage",
  route: "chat",
  scenario,
  async setup({ page }) {
    const blocked = new Set();
    await page.route(BLOCKED_RE, (route) => {
      const file = new URL(route.request().url()).pathname.split("/").pop();
      blocked.add(file);
      const js = file.endsWith(".js");
      return route.fulfill({
        status: 200,
        contentType: js ? "text/javascript" : "text/css",
        body: js ? "document.currentScript?.remove();" : "",
      });
    });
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
    const stage = page.locator(".chat-main > section.pk-eng-stage");
    await stage.locator('.pk-eng-row[data-id="i6"] .pk-eng-card--ask').waitFor({ timeout: 30_000 });

    const missing = BLOCKED.filter((file) => !blocked.has(file));
    if (missing.length) {
      throw new Error(`legacy injection not requested/blocked: ${missing.join(", ")}`);
    }
    const report = await page.evaluate(
      (ids) => {
        const root = document.documentElement;
        const own = [...document.querySelectorAll(".chat-main *")].find(
          (el) => el.children.length === 0 && el.textContent === "METRE-OWN-TIMELINE",
        );
        return {
          legacyTag: Boolean(document.querySelector('script[src*="laolao-metre-engine.js"]')),
          stages: document.querySelectorAll(".pk-eng-stage").length,
          engineOn: root.getAttribute("data-pk-engine"),
          title: root.dataset.pkEngineTitle ?? null,
          rows: Object.fromEntries(
            ids.map((id) => [id, document.querySelectorAll(`.pk-eng-row[data-id="${id}"]`).length]),
          ),
          ownTimelineVisible: own ? getComputedStyle(own).visibility !== "hidden" : false,
          stageChips: document.querySelectorAll(".pk-eng-stage .pk-eng-controls .pk-eng-chip")
            .length,
          state: document.querySelector(".pk-eng-stage .pk-eng-state")?.textContent ?? null,
          live: document.querySelector(".pk-eng-live .cle-status b")?.textContent ?? null,
          sideSheet: Boolean(document.getElementById("pk-eng-side")),
        };
      },
      items.map((item) => item.id),
    );
    console.log(`k6-metre-engine-stage: ${JSON.stringify(report)}`);
    if (report.legacyTag) {
      throw new Error("legacy <script src=laolao-metre-engine.js> is still on the page");
    }
    if (report.stages !== 1 || report.engineOn !== "on") {
      throw new Error(`expected one stage with data-pk-engine=on: ${JSON.stringify(report)}`);
    }
    const wrong = Object.entries(report.rows).filter(([, count]) => count !== 1);
    if (wrong.length) {
      throw new Error(`rows not drawn exactly once: ${JSON.stringify(wrong)}`);
    }
    if (report.ownTimelineVisible) {
      throw new Error("the session's own timeline shows through the stage");
    }
    if (
      report.title !== "登录页表单校验" ||
      report.state !== "等你" ||
      report.live !== "等你确认"
    ) {
      throw new Error(`stage chrome off: ${JSON.stringify(report)}`);
    }
    // the stage settles (row redraws, the status line) before the shot
    await page.waitForTimeout(600);
  },
});
