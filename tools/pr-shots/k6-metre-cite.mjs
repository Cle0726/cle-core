// Run with: node --import tsx tools/pr-shots/k6-metre-cite.mjs --out shots
// K6: Metre citation badges, sources row and hover card (ported from laolao-metre-cite.js + .css,
// now installed from ui/src/main.ts with styles from ui/src/styles/metre-cite.css).
import { captureShots } from "./lib.mjs";

const now = Date.now();
const sessionKey = "agent:metre:dashboard:current";

const searchResults = [
  {
    url: "https://developer.mozilla.org/zh-CN/docs/Web/CSS/color-mix",
    title: "color-mix() - CSS：层叠样式表 | MDN",
    snippet: "color-mix() 函数接受两个颜色值，返回在指定颜色空间中按给定比例混合后的颜色。",
  },
  {
    url: "https://www.w3.org/TR/css-color-5/",
    title: "CSS Color Module Level 5",
    snippet:
      "This module extends CSS Color with color-mix(), relative color syntax and contrast-color().",
  },
  {
    url: "https://caniuse.com/mdn-css_types_color_color-mix",
    title: "",
    snippet: "",
  },
];

const scenario = {
  assistantName: "Pinkie",
  sessionKey,
  models: [{ provider: "openai", id: "gpt-5.5", name: "GPT-5.5" }],
  historyMessages: [
    {
      role: "user",
      content: [{ type: "text", text: "color-mix() 现在能直接用吗？" }],
      timestamp: now - 5000,
    },
    {
      role: "assistant",
      content: [
        { type: "text", text: "我查一下。" },
        {
          type: "toolCall",
          id: "search-1",
          name: "web_search",
          arguments: { query: "css color-mix support" },
        },
      ],
      stopReason: "toolUse",
      timestamp: now - 4000,
    },
    {
      role: "toolResult",
      toolCallId: "search-1",
      toolName: "web_search",
      content: JSON.stringify({ results: searchResults }),
      timestamp: now - 3000,
    },
    {
      role: "assistant",
      model: "gpt-5.5",
      provider: "openai",
      content: [
        {
          type: "text",
          text: "能用。color-mix() 按比例混合两个颜色 [1]，规范在 CSS Color 5 里 [2]，主流浏览器都已支持 [3]。",
        },
      ],
      stopReason: "stop",
      timestamp: now - 2000,
    },
  ],
  methodResponses: {
    "skills.status": {
      workspaceDir: "/mock/workspace",
      managedSkillsDir: "/mock/skills",
      skills: [],
    },
    // Pinkie mode: the mode switcher derives Metre from agent:metre:* keys, and
    // metre-lock would send a locked Metre back to chat.
    "pinkie.guard.metreStatus": { locked: false, required: false, unlocked: true },
    "pinkie.session.lineage": { children: {}, states: {}, away: {} },
    "pinkie.session.title.metadata": { rows: {} },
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
          label: "color-mix",
          displayName: "color-mix",
          model: "gpt-5.5",
          modelProvider: "openai",
          updatedAt: now,
        },
      ],
    },
  },
};

await captureShots({
  name: "k6-metre-cite",
  route: "chat",
  scenario,
  async setup({ page }) {
    // Blocked legacy injection files (200, empty body): laolao-metre-cite.js and
    // laolao-metre-cite.css. The badges, sources row and card can then only come from
    // the native ui/src/lib/metre-cite boot and ui/src/styles/metre-cite.css.
    await page.route(/\/laolao-metre-cite\.(?:js|css)(?:\?|$)/, (route) =>
      route.fulfill({
        status: 200,
        contentType: route.request().url().includes(".css") ? "text/css" : "text/javascript",
        body: "",
      }),
    );
    // captureShots seeds project mode; this init script runs after it, so the
    // reload boots straight into Metre (the only mode the citation layer paints in).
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
    await page.reload();
    await page.locator('html[data-laolao-mode="metre"]').waitFor({ state: "attached" });
    await page.locator("#laolao-session-manager").waitFor({ timeout: 30_000 });
    await page.locator("#laolao-splash").waitFor({ state: "hidden", timeout: 30_000 });
    await page.waitForFunction(() => typeof window.Pinkie?.metreCite?.paint === "function");
    await page
      .locator(".pinkie-sources.pk-mcite-row .pk-mcite-chip")
      .nth(2)
      .waitFor({ state: "visible", timeout: 30_000 });
    const badge = page.locator('.chat-bubble .pinkie-cite[data-pk-cite-n="1"]');
    await badge.scrollIntoViewIfNeeded();
    await badge.hover();
    await page.locator(".pk-mcite-card").waitFor({ state: "visible", timeout: 10_000 });
  },
});
