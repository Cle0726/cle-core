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
// laolao-context-compact.js's page API, and where it keeps per-session compaction state.
const COMPACT_KEY = "__laolaoContextCompact";
const COMPACTION_STATE_PREFIX = "laolao.context-compaction.v1:";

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

// The copy laolao-context-compact.js renders for each seeded phase (no token counts, so
// "complete" keeps its plain description); each frame waits for both lines.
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
      // The notice must come from laolao-context-compact.js itself. Its render() runs on a
      // 900 ms domWatch poll and removes every .laolao-compaction-notice that has no stored
      // compaction state or sits outside the native [data-pinkie-compaction] slot, so a
      // hand-built notice only survived until the next poll (that is how 820-dark lost it).
      // Seed the stored state for the active session and let the injection build the notice.
      const sessionKey = await page
        .waitForFunction((api) => {
          const key = window[api]?.currentSessionKey?.();
          const slot =
            key &&
            Array.from(document.querySelectorAll("[data-pinkie-compaction]")).find(
              (node) => node.dataset.pinkieCompaction === key,
            );
          return slot ? key : null;
        }, COMPACT_KEY)
        .then((handle) => handle.jsonValue());
      await page.evaluate(
        ({ prefix, key, noticePhase }) => {
          const stamp = Date.now();
          // A finished phase expires 10 s after completedAt; date it ahead so the notice
          // outlives a slow capture instead of being swept mid-shot.
          localStorage.setItem(
            `${prefix}${encodeURIComponent(key)}`,
            JSON.stringify({
              phase: noticePhase,
              source: "manual",
              runId: "",
              startedAt: stamp - 4000,
              completedAt: stamp + 60_000,
              beforeTokens: null,
              beforeCount: null,
              afterTokens: null,
              message: "",
            }),
          );
        },
        { prefix: COMPACTION_STATE_PREFIX, key: sessionKey, noticePhase: phase },
      );
      const notice = page.locator(
        `[data-pinkie-compaction] > .laolao-compaction-notice[data-phase="${phase}"]`,
      );
      // Every frame: the title and description are on screen ...
      await notice
        .locator(".laolao-compaction-notice__copy", { hasText: copy.message })
        .waitFor({ state: "visible" });
      await notice
        .locator(".laolao-compaction-notice__note", { hasText: copy.description })
        .waitFor({ state: "visible" });
      await notice.evaluate((node) => node.scrollIntoView({ block: "center" }));
      // ... and the knot has painted opaque pixels into its canvas.
      await notice.locator(".pinkie-compaction-knot > canvas").waitFor({ state: "visible" });
      await page.waitForFunction((key) => window[key].status().frames > 0, GLYPH_KEY);
      await page.waitForFunction(() => {
        const canvas = document.querySelector(
          "[data-pinkie-compaction] > .laolao-compaction-notice .pinkie-compaction-knot > canvas",
        );
        if (!canvas?.width || !canvas.height) {
          return false;
        }
        const data = canvas.getContext("2d")?.getImageData(0, 0, canvas.width, canvas.height).data;
        return Boolean(data?.some((value, index) => index % 4 === 3 && value > 0));
      });
    },
  });
}
