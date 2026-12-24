// Run with: node --import tsx tools/pr-shots/glass-more.mjs --out shots
// 毛玻璃补充验收图：记忆匣、白板、工作台、学习台、有内容的定时任务、官方服务开关、确认弹窗。
// 只在碧琪模式下有意义（这些页面要注入和皮肤）。
import { captureShots } from "./lib.mjs";

const now = Date.now();
const session = (key, label) => ({
  key,
  kind: "direct",
  label,
  displayName: label,
  model: "gpt-5.5",
  modelProvider: "openai",
  updatedAt: now,
});

const base = {
  assistantName: "Pinkie",
  activeMode: "chat",
  sessionKey: "agent:main:main",
  models: [{ provider: "openai", id: "gpt-5.5", name: "GPT-5.5" }],
  historyMessages: [],
};

const methods = (extra = {}) => ({
  "skills.status": { workspaceDir: "/mock/workspace", managedSkillsDir: "/mock/skills", skills: [] },
  "pinkie.session.lineage": { children: {}, states: {}, away: {} },
  "pinkie.session.title.metadata": { rows: {} },
  "sessions.list": {
    count: 1,
    defaults: { model: "gpt-5.5", modelProvider: "openai", contextTokens: null },
    path: "",
    ts: now,
    sessions: [session("agent:main:main", "这周的安排")],
  },
  ...extra,
});

const memory = {
  ...base,
  methodResponses: methods({
    "pinkie.memory.list": {
      records: [
        { id: "m1", kind: "preference", key: "tone", text: "回答尽量简短，先给结论。", tags: ["语气"], pinned: true },
        { id: "m2", kind: "fact", key: "city", text: "常驻上海。", tags: ["地点"] },
        { id: "m3", kind: "fact", key: "study", text: "这学期在准备数学建模。", tags: ["学习"] },
      ],
    },
  }),
};

const FILES = { "README.md": "# proj\n\nnpm run dev\n", "src/game.js": "let a = 1;\n" };
const workbench = {
  ...base,
  activeMode: "project",
  sessionKey: "agent:project:main",
  methodResponses: methods({
    "pinkie.fs.status": { root: "/proj", agentId: "project", name: "proj", bound: true },
    "pinkie.fs.list": {
      entries: [
        { name: "src", path: "src", kind: "dir" },
        { name: "README.md", path: "README.md", kind: "file" },
      ],
    },
    "pinkie.fs.read": { kind: "text", content: FILES["README.md"], path: "README.md", readOnly: false, size: 20, mtimeMs: 1 },
    "pinkie.fs.stat": { stats: [{ path: "README.md", exists: true, kind: "file", size: 20, mtimeMs: 1 }] },
    "pinkie.fs.git": { repo: true, branch: "main", changes: [{ path: "src/game.js", status: "M" }] },
    "pinkie.fs.gitShow": { content: "", exists: false },
  }),
};

const desk = {
  ...base,
  activeMode: "learning",
  sessionKey: "agent:learning:main",
  methodResponses: methods({
    "pinkie.learning.focus.status": { active: false },
    "pinkie.learning.game.state": {
      form: { equipped: "daily", levels: {} },
      wallet: { stars: 12, seals: 1, shards: {} },
      today: { streak: 3, jar: { sets: 1, goal: 2 } },
    },
    "pinkie.learning.game.forms.list": { forms: [{ id: "daily", name: "日常碧琪" }] },
    "pinkie.learning.game.awards.pending": { awards: [] },
    "pinkie.learning.notes.toc": { inbox: 1, today: { count: 2 }, resting: 0, mistakes: 1, moved: 0, exams: [] },
    "pinkie.learning.notes.list": { notes: [], triage: { state: "idle" } },
  }),
};

const BOARD_KEY = "agent:thinking:glass";
const whiteboard = {
  ...base,
  activeMode: "thinking",
  sessionKey: BOARD_KEY,
  methodResponses: methods({
    "sessions.list": {
      count: 1,
      defaults: { model: "gpt-5.5", modelProvider: "openai", contextTokens: null },
      path: "",
      ts: now,
      sessions: [{ ...session(BOARD_KEY, "产品架构头脑风暴"), agentId: "thinking" }],
    },
    "pinkie.whiteboard.get": {
      ok: true,
      rev: 1,
      items: [
        { id: "n1", kind: "note", x: 120, y: 120, w: 200, h: 120, color: "sun", text: "核心目标", by: "user", rev: 1, updatedAt: now },
        { id: "b1", kind: "box", x: 400, y: 120, w: 220, h: 120, label: "原生控制面", by: "pinkie", rev: 1, updatedAt: now },
        { id: "l1", kind: "link", from: "n1", to: "b1", label: "驱动", by: "pinkie", rev: 1, updatedAt: now },
      ],
    },
    "pinkie.whiteboard.apply": { ok: true, items: [] },
  }),
};

const cron = {
  ...base,
  methodResponses: methods({
    "cron.status": { enabled: true, jobs: 2, nextWakeAtMs: now + 3_600_000 },
    "cron.list": {
      jobs: [
        {
          id: "j1",
          name: "每天早上看天气",
          enabled: true,
          createdAtMs: now,
          updatedAtMs: now,
          schedule: { kind: "cron", expr: "0 8 * * *", tz: "Asia/Shanghai" },
          sessionTarget: "isolated",
          wakeMode: "now",
          payload: { kind: "agentTurn", message: "查一下今天的天气" },
          state: {},
        },
        {
          id: "j2",
          name: "每周复盘提醒",
          enabled: false,
          createdAtMs: now,
          updatedAtMs: now,
          schedule: { kind: "cron", expr: "0 18 * * 5", tz: "Asia/Shanghai" },
          sessionTarget: "isolated",
          wakeMode: "now",
          payload: { kind: "agentTurn", message: "提醒我做本周复盘" },
          state: {},
        },
      ],
    },
    "pinkie.cron.targets": { targets: [] },
  }),
};

const official = {
  ...base,
  methodResponses: methods({
    "pinkie.official.status": { loggedIn: true, username: "xiaoming", modelCount: 3, points: 12000, isDefault: true },
    "pinkie.phone.status": { available: true, enabled: true, screen: true, phones: 1, state: "online" },
    "pinkie.trust.status": { full: false },
    "pinkie.briefing.status": { enabled: true, morning: "08:00", evening: "21:00" },
  }),
};

async function openMemory(page) {
  const entry = page.locator(".sidebar-footer-bar > .laolao-memory-entry[data-native-memory-entry]").first();
  await entry.waitFor({ state: "attached", timeout: 30000 });
  if (await entry.isVisible()) {
    await entry.click();
  } else {
    await page.locator(".laolao-footer-more:visible").first().click();
    await page.locator('.laolao-footer-overflow__item[data-action="memory"]:visible').first().click();
  }
  await page.locator("openclaw-memory-drawer .laolao-memory-card").first().waitFor({ timeout: 15000 });
}

const pages = [
  { name: "glass-memory", route: "chat", scenario: memory, open: openMemory },
  {
    name: "glass-whiteboard",
    route: "chat",
    scenario: whiteboard,
    open: async (page) => {
      const entry = page.locator(".pk-whiteboard-entry").first();
      await entry.waitFor({ timeout: 20000 });
      await entry.dispatchEvent("click");
      await page.locator('.pk-whiteboard[role="dialog"] svg [data-id="n1"]').first().waitFor({ state: "attached", timeout: 15000 });
    },
  },
  {
    name: "glass-workbench",
    route: "chat",
    scenario: workbench,
    open: async (page) => {
      await page.waitForFunction(() => typeof window.__pinkieWorkbench?.show === "function", null, { timeout: 20000 });
      await page.evaluate(() => window.__pinkieWorkbench.show());
      await page.evaluate(() => void window.__pinkieWorkbench.open("/proj/README.md", { pinned: true }));
      await page.waitForTimeout(2500);
    },
  },
  {
    name: "glass-study-desk",
    route: "chat",
    scenario: desk,
    ready: "#pinkie-study-desk",
    // 学习台还没对外开放，要带预览开关才进得去。
    prepare: async ({ page }) => {
      await page.addInitScript(() => {
        const mark = () => document.documentElement?.setAttribute("data-pinkie-desk-preview", "");
        mark();
        document.addEventListener("readystatechange", mark);
      });
    },
    open: async (page) => {
      const desk = page.locator("#pinkie-study-desk");
      if (!(await desk.isVisible())) {
        await page.getByText("学习台", { exact: true }).first().click({ timeout: 8000 });
      }
      await desk.waitFor({ state: "visible", timeout: 20000 });
    },
  },
  {
    name: "glass-confirm",
    route: "chat",
    scenario: { ...base, methodResponses: methods() },
    open: async (page, gateway) => {
      await gateway.emitGatewayEvent("exec.approval.requested", {
        id: "approval-glass",
        createdAtMs: Date.now(),
        expiresAtMs: Date.now() + 600_000,
        request: { command: "git push origin main", cwd: "/proj", agentId: "main", sessionKey: "agent:main:main" },
      });
      await page.locator(".exec-approval-card").first().waitFor({ state: "visible", timeout: 15000 });
    },
  },
  { name: "glass-cron-list", route: "cron", scenario: cron },
  {
    name: "glass-official",
    route: "settings/general",
    scenario: official,
    open: async (page) => {
      const card = page.locator("#pinkie-official-service");
      await card.waitFor({ timeout: 20000 });
      await card.locator('[role="switch"]').first().waitFor({ timeout: 15000 });
      await card.evaluate((node) => node.scrollIntoView({ block: "center" }));
    },
  },
];

const failed = [];
for (const item of pages) {
  try {
    await captureShots({
      name: item.name,
      route: item.route,
      scenario: item.scenario,
      widths: [1440],
      ready: item.ready,
      prepare: item.prepare,
      setup: async ({ page, gateway }) => {
        await page.waitForTimeout(1500);
        if (item.open) {
          // 打不开就让这一张报错，不拿别的页面充数。
          await item.open(page, gateway);
          await page.waitForTimeout(600);
        }
      },
    });
  } catch (error) {
    failed.push(`${item.name}: ${String(error).split("\n")[0]}`);
  }
}
if (failed.length) throw new Error(`页面没截成：\n${failed.join("\n")}`);
