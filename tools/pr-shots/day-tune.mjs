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
// 日间微调对比：同一批数据，原样一张、注入微调 CSS 一张。只用于挑方案，不进产品。
const L = 'html:where(:not([data-laolao-mode="metre"]))[data-theme-mode="light"]:not([data-pinkie-night]):not(#_t1):not(#_t2):not(#_t3):not(#_t4)';
const TUNE = `
${L} {
  --glass: rgba(249, 244, 246, 0.76);
  --glass-strong: rgba(249, 245, 247, 0.92);
  --glass-cell: rgba(250, 246, 248, 0.86);
  --glass-edge: rgba(110, 45, 80, 0.09);
  --glass-shadow: 0 8px 28px rgba(92, 32, 60, 0.08);
}
${L} body::before { filter: saturate(0.86) brightness(0.955) !important; }
${L} .shell::before { filter: saturate(0.86) brightness(0.955) !important; opacity: 0.38 !important; }
${L} .shell::after {
  background: linear-gradient(
    180deg,
    rgba(248, 238, 242, 0) 0%,
    rgba(246, 234, 239, 0.08) 18%,
    rgba(245, 232, 238, 0.17) 40%,
    rgba(244, 230, 236, 0.27) 62%,
    rgba(243, 229, 235, 0.34) 82%,
    rgba(243, 229, 235, 0.38) 100%
  ) !important;
}
${L} .agent-chat__input .pinkie-effort-trigger { border-color: transparent !important; }
`;

const probe = (page) =>
  page.evaluate(() =>
    [["html"], ["body"], ["body", "::before"], ["body", "::after"], [".shell"], [".shell", "::before"], [".shell", "::after"], [".card.chat"]].map(([sel, pseudo]) => {
      const node = document.querySelector(sel);
      if (!node) return sel + " none";
      const s = getComputedStyle(node, pseudo || null);
      return `${sel}${pseudo || ""} bg=${s.backgroundColor} img=${s.backgroundImage.slice(0, 160)} op=${s.opacity} filter=${s.filter}`;
    }),
  );

const settle = (page) => page.waitForTimeout(1200);
const failed = [];
for (const [name, scenario] of [["home", home], ["chat", chat]]) {
  for (const tuned of [false, true]) {
    const shot = `${tuned ? "tune" : "glass"}-${name}`;
    try {
      await captureShots({
        name: shot,
        route: "chat",
        scenario,
        widths: [1440],
        setup: async ({ page }) => {
          await settle(page);
          if (tuned) {
            await page.addStyleTag({ content: TUNE });
            await page.waitForTimeout(600);
          }
          console.log("PROBE " + shot + ": " + JSON.stringify(await probe(page)));
        },
      });
    } catch (error) {
      failed.push(`${shot}: ${String(error).split("\n")[0]}`);
    }
  }
}
if (failed.length) throw new Error(`页面没截成：\n${failed.join("\n")}`);
