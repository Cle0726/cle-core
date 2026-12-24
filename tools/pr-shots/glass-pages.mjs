// Run with: node --import tsx tools/pr-shots/glass-pages.mjs --out shots
// 毛玻璃设计的整体验收图：主要页面各截日间和夜间。只用模拟网关，不拦任何旧注入。
import { captureShots } from "./lib.mjs";

const now = Date.now();
const session = (key, label, preview, age) => ({
  key,
  kind: "direct",
  label,
  displayName: label,
  model: "gpt-5.5",
  modelProvider: "openai",
  lastMessagePreview: preview,
  updatedAt: now - age,
});

const base = {
  assistantName: "Pinkie",
  activeMode: "chat",
  sessionKey: "agent:main:main",
  models: [
    { provider: "openai", id: "gpt-5.5", name: "GPT-5.5" },
    { provider: "openai", id: "gpt-5.5-mini", name: "GPT-5.5 mini" },
  ],
  methodResponses: {
    "skills.status": {
      workspaceDir: "/mock/workspace",
      managedSkillsDir: "/mock/skills",
      skills: [],
    },
    "pinkie.session.lineage": { children: {}, states: {}, away: {} },
    "pinkie.session.title.metadata": { rows: {} },
    "pinkie.memory.list": {
      records: [
        { id: "m1", kind: "preference", key: "tone", text: "回答尽量简短，先给结论。", tags: ["语气"], pinned: true },
        { id: "m2", kind: "fact", key: "city", text: "常驻上海。", tags: ["地点"] },
      ],
    },
    "sessions.list": {
      count: 3,
      defaults: { model: "gpt-5.5", modelProvider: "openai", contextTokens: null },
      path: "",
      ts: now,
      sessions: [
        session("agent:main:main", "这周的安排", "下午三点对排期", 60_000),
        session("agent:main:poster", "海报排版", "标题换大一号", 3_600_000),
        session("agent:main:trip", "周末去哪儿", "西湖边走走", 86_400_000),
      ],
    },
  },
};

const history = [
  {
    role: "user",
    content: [{ type: "text", text: "帮我看看这周的安排" }],
    timestamp: now - 9000,
  },
  {
    role: "assistant",
    content: [
      { type: "text", text: "我先看一下项目说明。" },
      { type: "toolCall", id: "read-1", name: "read", arguments: { path: "README.md" } },
    ],
    stopReason: "toolUse",
    timestamp: now - 8000,
  },
  {
    role: "toolResult",
    toolCallId: "read-1",
    toolName: "read",
    content: "# 这周\n周三交初稿，周五对排期。",
    timestamp: now - 7000,
  },
  {
    role: "assistant",
    model: "gpt-5.5",
    provider: "openai",
    content: [
      {
        type: "text",
        text: "这周的安排如下。\n\n## 要做的事\n\n- **周三** 数学建模初稿\n- **周五** 和小林对排期\n\n| 事项 | 时间 | 状态 |\n|---|---|---|\n| 初稿 | 周三 | 进行中 |\n| 海报 | 周末 | 待开始 |\n\n```js\nconst days = ['周三', '周五'];\n```",
      },
    ],
    stopReason: "stop",
    timestamp: now - 6000,
  },
  {
    role: "user",
    content: [{ type: "text", text: "海报先放一放，先做初稿。" }],
    timestamp: now - 5000,
  },
  {
    role: "assistant",
    model: "gpt-5.5",
    provider: "openai",
    content: [{ type: "text", text: "好，这周先做初稿。" }],
    stopReason: "stop",
    timestamp: now - 4000,
  },
];

const chat = { ...base, historyMessages: history };
const home = { ...base, historyMessages: [] };
const metre = {
  ...base,
  assistantName: "Metre",
  sessionKey: "agent:metre:main",
  historyMessages: [],
  methodResponses: {
    ...base.methodResponses,
    "exec.approval.list": { approvals: [] },
    "plugin.approval.list": { approvals: [] },
    "pinkie.guard.metreStatus": { locked: false },
    "pinkie.metre.today": { ok: true },
  },
};

// 打开浮层失败不让整组截图作废：截到什么看什么。
async function attempt(page, action) {
  try {
    await action();
    await page.waitForTimeout(400);
  } catch (error) {
    console.warn(String(error).split("\n")[0]);
  }
}

const settle = (page) => page.waitForTimeout(1200);

// 日间不刺眼：列出占屏 2% 以上、比 surface（#F5F1EF）还亮的底色或带纯白的渐变，写进日志。
const brightBlocks = (page) =>
  page.evaluate(() => {
    const cap = 241.7;
    const area = innerWidth * innerHeight;
    const rgb = (value) => {
      const n = (value.match(/[\d.]+/g) || []).map(Number);
      return value.startsWith("color(") ? [n[0] * 255, n[1] * 255, n[2] * 255, n[3] ?? 1] : [n[0], n[1], n[2], n[3] ?? 1];
    };
    const found = [];
    for (const el of document.querySelectorAll("*")) {
      const box = el.getBoundingClientRect();
      const w = Math.min(box.right, innerWidth) - Math.max(box.left, 0);
      const h = Math.min(box.bottom, innerHeight) - Math.max(box.top, 0);
      if (w <= 0 || h <= 0 || w * h < area * 0.02) continue;
      for (const pseudo of [null, "::before", "::after"]) {
        const style = getComputedStyle(el, pseudo);
        if (style.visibility === "hidden" || style.display === "none" || (pseudo && style.content === "none")) continue;
        const [r, g, b, a] = rgb(style.backgroundColor);
        const bright = a >= 0.4 && 0.2126 * r + 0.7152 * g + 0.0722 * b > cap;
        const white = /rgba?\(255, 255, 255(, (0\.[4-9]|1))?\)/.test(style.backgroundImage);
        if (!bright && !white) continue;
        const name = `${el.tagName.toLowerCase()}${el.id ? "#" + el.id : ""}.${[...el.classList].slice(0, 3).join(".")}${pseudo || ""}`;
        found.push(`${name} ${Math.round((w * h * 100) / area)}% ${bright ? style.backgroundColor : style.backgroundImage.slice(0, 80)}`);
      }
    }
    return found;
  });
const pages = [
  { name: "glass-home", route: "chat", scenario: home },
  { name: "glass-chat", route: "chat", scenario: chat },
  {
    name: "glass-mode-menu",
    route: "chat",
    scenario: home,
    open: (page) => page.locator(".laolao-mode-switcher").first().click({ timeout: 5000 }),
  },
  {
    name: "glass-model-menu",
    route: "chat",
    scenario: chat,
    open: (page) =>
      page.locator(".chat-controls__model > summary").first().click({ timeout: 5000 }),
  },
  // 其他模式各有自己的强调色，对话页各看一张。
  ...["project", "thinking", "learning", "unrestricted"].map((mode) => ({
    name: `glass-mode-${mode}`,
    route: "chat",
    scenario: { ...chat, activeMode: mode, sessionKey: `agent:${mode}:main` },
    // 学习模式不显示默认的会话列表
    ready: mode === "learning" ? ".agent-chat__input" : undefined,
  })),
  { name: "glass-settings", route: "settings/general", scenario: home },
  { name: "glass-appearance", route: "settings/appearance", scenario: home },
  { name: "glass-usage", route: "usage", scenario: home },
  { name: "glass-cron", route: "cron", scenario: home },
  { name: "glass-skills", route: "skills", scenario: home },
  {
    name: "glass-metre",
    route: "chat",
    scenario: metre,
    open: (page) => page.locator(".pk-metre-prompt__text").first().waitFor({ timeout: 15000 }),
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
      setup: async ({ page, theme }) => {
        await settle(page);
        if (item.open) await attempt(page, () => item.open(page));
        if (theme === "light")
          console.log(`BRIGHT ${item.name}: ${JSON.stringify(await brightBlocks(page))}`);
      },
    });
  } catch (error) {
    failed.push(`${item.name}: ${String(error).split("\n")[0]}`);
  }
}
if (failed.length) throw new Error(`页面没截成：\n${failed.join("\n")}`);
