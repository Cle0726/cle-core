// Run with: node --import tsx tools/pr-shots/k6-metre-library.mjs --out shots
// K6: Metre library read-only preview panel (ported from laolao-metre-library.js + .css,
// now installed from ui/src/main.ts with styles from ui/src/styles/metre-library.css).
import { captureShots } from "./lib.mjs";

const now = Date.now();
const sessionKey = "agent:metre:dashboard:current";
const previewText = [
  "# 登录页改版",
  "",
  "- 主色换成钴蓝 #2F4BB0",
  "- 按钮高度统一 36px",
  "- 夜间模式下输入框描边提亮",
  "",
  "| 页面 | 状态 |",
  "| --- | --- |",
  "| 登录 | 已改 |",
  "| 注册 | 待改 |",
].join("\n");

const scenario = {
  assistantName: "Pinkie",
  sessionKey,
  models: [{ provider: "openai", id: "gpt-5.5", name: "GPT-5.5" }],
  historyMessages: [
    {
      role: "user",
      content: [{ type: "text", text: "把改版说明整理成 notes.md。" }],
      timestamp: now - 4000,
    },
    {
      role: "assistant",
      model: "gpt-5.5",
      provider: "openai",
      content: [{ type: "text", text: "已写好 notes.md。" }],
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
    "pinkie.fs.status": { root: "/mock/workspace" },
    "pinkie.fs.read": { kind: "text", content: previewText, truncated: false },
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
          label: "登录页",
          displayName: "登录页",
          model: "gpt-5.5",
          modelProvider: "openai",
          updatedAt: now,
        },
      ],
    },
  },
};

await captureShots({
  name: "k6-metre-library",
  route: "chat",
  scenario,
  async setup({ page }) {
    // Blocked legacy injection files (200, empty body): laolao-metre-library.js and
    // laolao-metre-library.css. The preview panel and its styles can then only come from
    // the native ui/src/lib/metre-library boot and ui/src/styles/metre-library.css.
    await page.route(/\/laolao-metre-library\.(?:js|css)(?:\?|$)/, (route) =>
      route.fulfill({
        status: 200,
        contentType: route.request().url().includes(".css") ? "text/css" : "text/javascript",
        body: "",
      }),
    );
    // captureShots seeds project mode; this init script runs after it, so the
    // reload boots straight into Metre (the only mode the library panel shows in).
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
    // The workbench path needs a real file system; the read-only preview is the panel
    // this migration paints, so open it directly through the published API.
    await page.waitForFunction(
      () => typeof window.Pinkie?.metreLibrary?.openPreview === "function",
    );
    await page.evaluate(() => {
      void window.Pinkie.metreLibrary.openPreview("/mock/workspace/notes.md");
    });
    await page
      .locator(".pk-mlib-preview__text")
      .filter({ hasText: "登录页改版" })
      .waitFor({ state: "visible", timeout: 30_000 });
  },
});
