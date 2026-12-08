// K6 metre-engine (3/3): the changes drawer — the stage's 改动 chip opens an
// aside with the engine thread's changed files and its diff
// (pinkie.engines.diff), drawn by cle-core
// (ui/src/lib/metre-engine/metre-engine-drawer.ts) instead of
// laolao-metre-engine.js. At 1440 it is the stage's second grid column; below
// 860px it covers the stage.
//
// Legacy injection blocked: every request for
//   laolao-metre-engine.js   (answered with `document.currentScript?.remove();`,
//                             so its own <script> tag leaves the page too —
//                             the native layer stands down while that tag exists)
//   laolao-metre-engine.css  (answered with an empty 200)
// The script fails unless both files were requested and blocked, no legacy
// <script> tag is left, exactly one stage and one drawer are drawn, the drawer
// lists both files (relative to the folder; 改了 for the one with no counts)
// and the diff lines, and it sits beside (1440) or over (820) the feed.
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

const changes = [
  { file: "/work/app/src/login/login-form.ts", additions: 18, deletions: 3 },
  { file: "/work/app/src/login/login-form.test.ts", additions: 24, deletions: 0 },
  { file: "/work/app/assets/login-hero.png", additions: 0, deletions: 0, counted: false },
];
const diff = [
  "diff --git a/src/login/login-form.ts b/src/login/login-form.ts",
  "--- a/src/login/login-form.ts",
  "+++ b/src/login/login-form.ts",
  "@@ -9,6 +9,21 @@ export function validate(form: LoginForm) {",
  "   const errors: string[] = [];",
  "-  if (!form.email) errors.push('email');",
  "-  if (!form.password) errors.push('password');",
  "-  return errors;",
  "+  if (!EMAIL_RE.test(form.email.trim())) {",
  "+    errors.push('邮箱格式不对');",
  "+  }",
  "+  if (form.password.length < 8) {",
  "+    errors.push('密码至少 8 位');",
  "+  }",
  "+  return errors;",
  " }",
].join("\n");

const items = [
  { id: "i1", kind: "you", text: "把登录页的表单校验补上，再跑一下测试。" },
  {
    id: "i2",
    kind: "edit",
    status: "completed",
    file: "/work/app/src/login/login-form.ts",
    additions: 18,
    deletions: 3,
  },
  {
    id: "i3",
    kind: "command",
    status: "completed",
    command: "pnpm test src/login",
    output: "12 passed",
    exitCode: 0,
  },
  {
    id: "i4",
    kind: "reply",
    text: "校验补好了，测试 12 条都过了：\n\n- 邮箱格式\n- 密码至少 8 位",
  },
];

const view = {
  pref: {
    engine: "claudeAgent",
    model: "claude-sonnet-5-5",
    level: "full-access",
    folder: "/work/app",
    threadId: "thread-1",
  },
  summary: {
    status: "idle",
    pending: [],
    runStartedAt: iso(90_000),
    items,
    changes,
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
    "pinkie.engines.diff": { diff, changes },
    "pinkie.engines.status": { enabled: true },
    "pinkie.engines.sessions": {
      sessions: { [sessionKey]: { name: "Claude Code", modelName: "Sonnet 5.5", status: "idle" } },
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
  name: "k6-metre-engine-drawer",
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
    const chip = stage.locator(".pk-eng-controls .pk-eng-chip--changes");
    await chip.waitFor({ timeout: 30_000 });
    await chip.click();
    const drawer = stage.locator("aside.pk-eng-drawer");
    await drawer.locator(".pk-eng-diff .pk-eng-diff__l--add").first().waitFor({ timeout: 30_000 });

    const missing = BLOCKED.filter((file) => !blocked.has(file));
    if (missing.length) {
      throw new Error(`legacy injection not requested/blocked: ${missing.join(", ")}`);
    }
    const report = await page.evaluate(() => {
      const box = (el) => el?.getBoundingClientRect();
      const aside = document.querySelector(".pk-eng-stage > aside.pk-eng-drawer");
      const scroll = box(document.querySelector(".pk-eng-stage .pk-eng-scroll"));
      const side = box(aside);
      const host = box(document.querySelector(".pk-eng-stage"));
      return {
        legacyTag: Boolean(document.querySelector('script[src*="laolao-metre-engine.js"]')),
        stages: document.querySelectorAll(".pk-eng-stage").length,
        drawers: document.querySelectorAll(".pk-eng-drawer").length,
        open: document.querySelector(".pk-eng-stage")?.classList.contains("pk-eng-stage--drawer"),
        hidden: aside?.hidden ?? null,
        pressed: document.querySelector(".pk-eng-chip--changes")?.getAttribute("aria-pressed"),
        sum: aside?.querySelector(".pk-eng-drawer__sum")?.textContent ?? null,
        files: [...(aside?.querySelectorAll(".pk-eng-drawer__file") ?? [])].map((row) =>
          [...row.children].map((cell) => cell.textContent).join(" "),
        ),
        adds: aside?.querySelectorAll(".pk-eng-diff__l--add").length ?? 0,
        dels: aside?.querySelectorAll(".pk-eng-diff__l--del").length ?? 0,
        hunks: aside?.querySelectorAll(".pk-eng-diff__l--hunk").length ?? 0,
        width: innerWidth,
        drawerLeft: side ? Math.round(side.left) : null,
        drawerWidth: side ? Math.round(side.width) : null,
        feedRight: scroll ? Math.round(scroll.right) : null,
        stageLeft: host ? Math.round(host.left) : null,
        stageWidth: host ? Math.round(host.width) : null,
      };
    });
    console.log(`k6-metre-engine-drawer: ${JSON.stringify(report)}`);
    if (report.legacyTag) {
      throw new Error("legacy <script src=laolao-metre-engine.js> is still on the page");
    }
    if (report.stages !== 1 || report.drawers !== 1) {
      throw new Error(`expected one stage and one drawer: ${JSON.stringify(report)}`);
    }
    if (!report.open || report.hidden || report.pressed !== "true") {
      throw new Error(`drawer did not open: ${JSON.stringify(report)}`);
    }
    const want = [
      "src/login/login-form.ts +18 −3",
      "src/login/login-form.test.ts +24 −0",
      "assets/login-hero.png 改了",
    ];
    if (report.sum !== "3 个文件" || JSON.stringify(report.files) !== JSON.stringify(want)) {
      throw new Error(`drawer file list off: ${JSON.stringify(report)}`);
    }
    if (report.adds !== 7 || report.dels !== 3 || report.hunks !== 1) {
      throw new Error(`diff lines off: ${JSON.stringify(report)}`);
    }
    if (report.width > 860) {
      // second grid column, right of the feed
      if (report.drawerLeft < report.feedRight - 1 || report.drawerWidth < 300) {
        throw new Error(`drawer not beside the feed: ${JSON.stringify(report)}`);
      }
    } else if (
      Math.abs(report.drawerLeft - report.stageLeft) > 1 ||
      Math.abs(report.drawerWidth - report.stageWidth) > 1
    ) {
      // covers the stage, not squeezed into a 0-wide column
      throw new Error(`drawer does not cover the stage at narrow width: ${JSON.stringify(report)}`);
    }
    // the drawer settles before the shot
    await page.waitForTimeout(600);
  },
});
