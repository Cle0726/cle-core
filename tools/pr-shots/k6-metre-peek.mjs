// K6: Metre sidebar session-row hover preview card (name, last-message
// preview, state · model · time) -- ported from laolao-metre-peek.js as
// lib/metre-peek/peek-card.ts over the already-migrated peek.ts, installed
// from main.ts via metre-peek-boot.ts as Pinkie.metrePeek, styled by
// styles/metre-peek.css.
//
// Metre mode, 1440 and 820, day / night. The pointer rests on the running
// session's row; after the 450 ms delay the card shows to the right of the
// sidebar. At 820 the sidebar can be collapsed, where the row is off screen
// and the card does not pop by design, so the card is only required when the
// row is visible.
//
// Legacy injection blocked (17:32 rule): every request for
//   laolao-metre-peek.js
//   laolao-metre-peek.css
// is answered with an empty 200. laolao-metre-list.js stays: it is what calls
// Pinkie.metrePeek.mark() after each redraw. The script fails unless both
// files were requested and blocked, and unless Pinkie.metrePeek is the
// cle-core bridge (it has dispose(); the legacy object does not).
import { captureShots } from "./lib.mjs";

const now = Date.now();
const min = 60_000;
const sessionKey = "agent:metre:dashboard:current";
const BLOCKED = ["laolao-metre-peek.js", "laolao-metre-peek.css"];
const BLOCKED_RE = /\/laolao-metre-peek\.(js|css)(?:\?|$)/;

const base = { agentId: "metre", kind: "direct", modelProvider: "openai" };
const sessions = [
  {
    ...base,
    key: sessionKey,
    label: "重连退避加抖动",
    displayName: "重连退避加抖动",
    model: "openai/gpt-5.5",
    lastMessagePreview:
      "抖动已经加在上限之前，最坏情况不会再超过 30 秒；正在补断线后立即重连的单测，跑完就推。",
    hasActiveRun: true,
    status: "running",
    updatedAt: now - 3 * min,
  },
  {
    ...base,
    key: "agent:metre:dashboard:review-479",
    label: "审 #479 会话导出",
    displayName: "审 #479 会话导出",
    model: "openai/gpt-5.5",
    lastMessagePreview: "要不要把导出格式改成 JSONL？",
    hasActiveRun: false,
    phase: "waiting",
    updatedAt: now - 47 * min,
  },
];

const scenario = {
  assistantName: "Pinkie",
  sessionKey,
  models: [{ provider: "openai", id: "gpt-5.5", name: "GPT-5.5" }],
  historyMessages: [
    {
      role: "user",
      content: [{ type: "text", text: "重连退避加上抖动，顺手补单测。" }],
      timestamp: now - 4 * min,
    },
    {
      role: "assistant",
      model: "gpt-5.5",
      provider: "openai",
      content: [{ type: "text", text: "抖动已经加在上限之前，正在跑单测。" }],
      stopReason: "stop",
      timestamp: now - 3 * min,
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
    "pinkie.fs.status": {
      root: "/mock/cle-core",
      workspaceRoot: "/mock/workspace",
      name: "cle-core",
      bound: true,
      agentId: "metre",
    },
    "pinkie.fs.list": { entries: [] },
    "sessions.list": {
      count: sessions.length,
      defaults: { model: "gpt-5.5", modelProvider: "openai", contextTokens: null },
      path: "",
      ts: now,
      sessions,
    },
  },
};

await captureShots({
  name: "k6-metre-peek",
  route: "chat",
  scenario,
  async setup({ page }) {
    const blocked = new Set();
    await page.route(BLOCKED_RE, (route) => {
      const file = new URL(route.request().url()).pathname.split("/").pop();
      blocked.add(file);
      return route.fulfill({
        status: 200,
        contentType: file.endsWith(".css") ? "text/css" : "text/javascript",
        body: "",
      });
    });
    // captureShots seeds project mode; this init script runs after it, so the
    // reload boots straight into Metre (the only mode the card shows in).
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
    await page
      .getByText("抖动已经加在上限之前，正在跑单测。", { exact: true })
      .first()
      .waitFor({ timeout: 30_000 });

    const missing = BLOCKED.filter((file) => !blocked.has(file));
    if (missing.length) {
      throw new Error(`legacy injection not requested/blocked: ${missing.join(", ")}`);
    }
    const native = await page.evaluate(
      () => typeof globalThis.Pinkie?.metrePeek?.dispose === "function",
    );
    if (!native) {
      throw new Error("Pinkie.metrePeek is not the cle-core bridge");
    }

    const row = page
      .locator(`aside.sidebar .session-row-host[data-session-key="${sessionKey}"]`)
      .first();
    await row.waitFor({ state: "attached", timeout: 30_000 });
    // The reload above brings the Metre splash back, and captureShots only
    // waits for it after setup: until it leaves it intercepts the hover.
    await page.locator("#laolao-splash").waitFor({ state: "hidden", timeout: 30_000 });
    if (await row.isVisible()) {
      const link = row.locator(".sidebar-recent-session__link").first();
      await link.waitFor({ state: "visible", timeout: 10_000 });
      await link.scrollIntoViewIfNeeded();
      await link.hover();
      const card = page.locator("#pk-mpeek");
      await card.waitFor({ timeout: 10_000 });
      await card.locator(".pk-mpeek__text").filter({ hasText: "抖动已经加在上限之前" }).waitFor();
    } else {
      console.log(
        `k6-metre-peek: sidebar row off screen at ${page.viewportSize()?.width}, no card by design`,
      );
    }
    await page.waitForTimeout(300);
  },
});
