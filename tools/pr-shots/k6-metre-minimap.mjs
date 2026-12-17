// K6 PR screenshots: `laolao-metre-minimap` (Metre-mode timeline minimap).
//
// Captures the native implementation only — `ui/src/lib/metre-minimap/metre-minimap-boot.ts`
// plus `ui/src/styles/metre-minimap.css` — rendered in Metre mode at 1440 and 820 wide,
// in both day and night themes.
//
// The legacy Pinkie injection files are blocked so they cannot paint over the native code:
//   - laolao-metre-minimap.js
//   - laolao-metre-minimap.css
// Both are answered with a 200 empty body via `page.route`, then the page is reloaded so
// ONLY the native minimap renders.

import { captureShots } from "./lib.mjs";

const BLOCKED = /\/laolao-metre-minimap\.(?:js|css)(?:\?|$)/;

const sessionKey = "agent:metre:minimap:current";
const now = Date.now();

const turns = [
  {
    user: "先梳理一下时间线缩略条要解决什么问题？",
    assistant: [
      "时间线缩略条的目标是让长对话在 Metre 模式下也能快速定位。",
      "每一个用户回合对应一个刻度，点击刻度即可跳回该回合的起点。",
      "右侧的视窗带表示当前可见区域，滚动时实时跟随。",
      "它只在对话足够长时出现：至少三个用户回合，且内容高度超过可视区域。",
      "这样短对话保持干净，长对话又不会迷路。",
      "整体实现不依赖旧的注入脚本，完全由内核原生代码负责。",
    ],
  },
  {
    user: "原生实现和旧注入脚本的边界怎么划分？",
    assistant: [
      "旧注入脚本 laolao-metre-minimap.js 直接操作 DOM，样式写在 laolao-metre-minimap.css。",
      "原生实现改为 metre-minimap-boot.ts 启动，样式收敛到 styles/metre-minimap.css。",
      "启动模块只在 data-laolao-mode 为 metre 时挂载，其余模式完全不触碰页面。",
      "对外暴露 window.Pinkie.metreMinimap.paint，方便调试与截图时手动重绘。",
      "截图脚本会把旧文件拦截为空响应，确保看到的只有原生渲染结果。",
      "这样对比基线时不会混入两套实现叠加的效果。",
    ],
  },
  {
    user: "刻度的位置是怎么计算的？",
    assistant: [
      "刻度位置取每个 .chat-group.user 相对 .chat-thread 的 offsetTop。",
      "再除以 scrollHeight，得到 0 到 1 之间的比例，映射到缩略条高度。",
      "相邻刻度过近时会做最小间距修正，避免按钮重叠无法点击。",
      "当前回合通过 aria-current 标记，读屏软件也能感知所在位置。",
      "窗口尺寸变化或新消息到达时，统一走一次节流后的重绘。",
      "重绘只更新必要的属性，不会整体重建节点，滚动保持流畅。",
    ],
  },
  {
    user: "视窗带在窄屏下会不会挡住内容？",
    assistant: [
      "缩略条固定贴在线程右缘，宽度很窄，不占用正文排版空间。",
      "在 820 宽度下仍然保持同样的定位方式，只是刻度间距按比例收缩。",
      "视窗带使用半透明填充，日间与夜间主题分别取对应的设计变量。",
      "指针悬停时才提高不透明度，平时尽量低调，不干扰阅读。",
      "焦点样式沿用 Control UI 现有的描边规范，键盘导航清晰可见。",
      "整体外观与现有界面保持一致，截图差异控制在红线以内。",
    ],
  },
  {
    user: "点击刻度跳转时滚动行为怎么处理？",
    assistant: [
      "点击刻度会把对应用户回合滚动到线程顶部附近，留出少量上边距。",
      "默认使用平滑滚动，如果用户开启了减少动态效果则直接跳转。",
      "跳转过程中暂停自动贴底逻辑，避免被新消息再次拉回底部。",
      "滚动结束后重新计算 aria-current，让高亮刻度与可见内容对齐。",
      "全程不抛出异常，也不修改会话数据，只影响视图位置。",
      "这部分在单元测试里覆盖了边界：首个回合、末个回合与中间回合。",
    ],
  },
  {
    user: "最后总结一下验收要点。",
    assistant: [
      "第一，只有原生代码渲染，旧注入文件被拦截后页面无报错。",
      "第二，1440 与 820 两种宽度下缩略条都能出现，刻度数量与用户回合一致。",
      "第三，日间与夜间主题下视窗带和当前刻度都清晰可辨。",
      "第四，点击任意刻度可以正确跳转，并更新当前回合标记。",
      "第五，短对话不显示缩略条，不影响其他模式的界面外观。",
      "满足以上几点即可进入超级碧琪联调与截图基线对比。",
    ],
  },
];

const historyMessages = turns.flatMap((turn, index) => {
  const base = now - (turns.length - index) * 120_000;
  return [
    {
      role: "user",
      content: [{ type: "text", text: turn.user }],
      timestamp: base,
    },
    {
      role: "assistant",
      content: [{ type: "text", text: turn.assistant.join("\n\n") }],
      timestamp: base + 30_000,
    },
  ];
});

const scenario = {
  sessionKey,
  assistantName: "Pinkie",
  models: [{ provider: "openai", id: "gpt-5.5", name: "GPT-5.5" }],
  historyMessages,
  methodResponses: {
    "skills.status": {
      workspaceDir: "/mock/workspace",
      managedSkillsDir: "/mock/skills",
      skills: [],
    },
    "pinkie.guard.metreStatus": { locked: false, required: false, unlocked: true },
    "pinkie.session.lineage": { children: {}, states: {}, away: {} },
    "pinkie.session.title.metadata": { rows: {} },
    "sessions.list": {
      sessions: [
        {
          key: sessionKey,
          agentId: "metre",
          kind: "direct",
          label: "时间线缩略条",
          displayName: "时间线缩略条",
          model: "gpt-5.5",
          modelProvider: "openai",
          updatedAt: now,
        },
      ],
    },
  },
};

await captureShots({
  name: "k6-metre-minimap",
  route: "chat",
  scenario,
  widths: [1440, 820],
  async setup({ page }) {
    await page.route(BLOCKED, (route) => {
      const isCss = /\.css(?:\?|$)/.test(route.request().url());
      return route.fulfill({
        status: 200,
        contentType: isCss ? "text/css" : "text/javascript",
        body: "",
      });
    });

    await page.addInitScript(() => {
      localStorage.setItem("laolao:active-mode", "metre");
      localStorage.setItem("laolao.workspaceMode.v1", "metre");
      const applyMode = () => {
        document.documentElement?.setAttribute("data-laolao-mode", "metre");
      };
      applyMode();
      document.addEventListener("readystatechange", () => {
        if (document.readyState === "interactive") {
          applyMode();
        }
      });
    });

    await page.reload();

    await page
      .locator('html[data-laolao-mode="metre"]')
      .waitFor({ state: "attached", timeout: 30_000 });
    await page.waitForFunction(
      () => document.querySelectorAll(".chat-group.user").length >= 6,
      undefined,
      { timeout: 30_000 },
    );

    await page.waitForFunction(
      () => typeof window.Pinkie?.metreMinimap?.paint === "function",
      undefined,
      { timeout: 30_000 },
    );
    await page.evaluate(
      () =>
        new Promise((resolve) => {
          requestAnimationFrame(() => requestAnimationFrame(() => resolve(undefined)));
        }),
    );
    await page.evaluate(() => window.Pinkie.metreMinimap.paint());

    await page.locator("nav.pk-mmap").waitFor({ state: "visible", timeout: 30_000 });
    await page.waitForFunction(
      () => document.querySelectorAll(".pk-mmap__tick").length >= 6,
      undefined,
      { timeout: 30_000 },
    );
    await page
      .locator(".pk-mmap__tick[aria-current]")
      .first()
      .waitFor({ state: "visible", timeout: 30_000 });
    await page.locator(".pk-mmap__band").first().waitFor({ state: "visible", timeout: 30_000 });

    const pageErrors = [];
    const onPageError = (error) => {
      pageErrors.push(error);
    };
    page.on("pageerror", onPageError);
    await page.locator(".pk-mmap__tick").nth(1).click();
    await page.waitForTimeout(250);
    page.off("pageerror", onPageError);
    if (pageErrors.length > 0) {
      throw new Error(`minimap tick jump raised page errors: ${pageErrors.join("; ")}`);
    }
  },
});
