// Run with: node --import tsx tools/pr-shots/k6-compaction-glyph.mjs --out shots
// K6: context-compaction "收束" knot (ported line-for-line from laolao-compaction-glyph.js,
// installed from ui/src/main.ts via ui/src/lib/compaction-glyph/compaction-glyph-boot.ts).
//
// The contexts run with reduced motion, so the glyph paints its static picture exactly
// as the injection did: "complete" = the tied knot, the period and the closing hairline;
// "failed" = the stroke stopping at 56% in the fail colour, no period. One renderer per
// document, so each phase is its own capture.
import { captureShots } from "./lib.mjs";

const now = Date.now();
// The legacy bridge name context-compact calls; passed into the page as an argument.
const GLYPH_KEY = "__pinkieCompactionGlyph";

const scenario = {
  assistantName: "Pinkie",
  sessionKey: "main",
  models: [{ provider: "openai", id: "gpt-5.5", name: "GPT-5.5" }],
  historyMessages: [
    {
      role: "user",
      content: [{ type: "text", text: "把这周的改动整理成一份清单。" }],
      timestamp: now - 4000,
    },
    {
      role: "assistant",
      model: "gpt-5.5",
      provider: "openai",
      content: [{ type: "text", text: "好的，清单整理好了：登录页改版、夜间配色、导出修复。" }],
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
    "pinkie.session.lineage": { children: {}, states: {}, away: {} },
    "pinkie.session.title.metadata": { rows: {} },
  },
};

// The copy laolao-context-compact.js writes for each phase (unchanged here).
const PHASES = {
  complete: { message: "对话整理好啦", description: "最近的内容已保留，可以继续当前任务。" },
  failed: { message: "这次整理没有完成", description: "当前对话仍保留，可以稍后再试。" },
};

for (const [phase, copy] of Object.entries(PHASES)) {
  await captureShots({
    name: `k6-compaction-glyph-${phase}`,
    route: "chat",
    scenario,
    async prepare({ page }) {
      // Blocked legacy injection file (200, empty body): laolao-compaction-glyph.js.
      // context-compact only loads it when __pinkieCompactionGlyph is missing, so the
      // knot below can only come from the native compaction-glyph boot.
      await page.route(/\/laolao-compaction-glyph\.js(?:\?|$)/, (route) =>
        route.fulfill({ status: 200, contentType: "text/javascript", body: "" }),
      );
    },
    async setup({ page }) {
      await page.locator("#laolao-session-manager").waitFor({ timeout: 30_000 });
      await page.locator("#laolao-splash").waitFor({ state: "hidden", timeout: 30_000 });
      await page.waitForFunction((key) => typeof window[key]?.mount === "function", GLYPH_KEY);
      await page.locator(".chat-thread-inner .chat-group.assistant").first().waitFor();
      await page.evaluate(
        ({ key, noticePhase, message, description }) => {
          // Same structure laolao-context-compact.js builds for the timeline notice.
          const notice = document.createElement("div");
          notice.className = "laolao-compaction-notice";
          notice.setAttribute("role", "status");
          notice.dataset.laolaoCompactionNotice = "true";
          notice.dataset.motion = "running";
          notice.dataset.phase = noticePhase;
          const icon = document.createElement("span");
          icon.className = "laolao-compaction-notice__icon";
          icon.setAttribute("aria-hidden", "true");
          icon.textContent = "C.le.";
          const strong = document.createElement("strong");
          strong.className = "laolao-compaction-notice__copy";
          strong.textContent = message;
          const note = document.createElement("span");
          note.className = "laolao-compaction-notice__note";
          note.textContent = description;
          const elapsed = document.createElement("span");
          elapsed.className = "laolao-compaction-notice__elapsed";
          notice.append(icon, strong, note, elapsed);
          document.querySelector(".chat-thread-inner")?.append(notice);
          window[key].mount(icon, noticePhase);
          notice.scrollIntoView({ block: "center" });
        },
        { key: GLYPH_KEY, noticePhase: phase, ...copy },
      );
      await page.locator(".laolao-compaction-notice .pinkie-compaction-knot > canvas").waitFor();
      await page.waitForFunction((key) => window[key].status().frames > 0, GLYPH_KEY);
    },
  });
}
