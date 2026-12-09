// Run with: node --import tsx tools/pr-shots/k6-cle-space.mjs --out shots
// K6: C.le. signature stage in the process-card title row (laolao-cle-stage.js +
// laolao-cle-space.js, migrated in #70 as ui/src/lib/cle-signature/), now installed from
// ui/src/main.ts via cle-stage-boot.ts with styles from ui/src/styles/boot/659-cle-stage.css.
// captureShots runs with reduced motion, so the title row shows the static vector
// signature glyph (the three.js particle glyph only runs during a live turn).
import assert from "node:assert/strict";
import { captureShots } from "./lib.mjs";

const now = Date.now();

await captureShots({
  name: "k6-cle-space",
  route: "/chat",
  scenario: {
    assistantName: "Pinkie",
    sessionKey: "agent:chat:main",
    models: [{ provider: "openai", id: "gpt-5.5", name: "GPT-5.5" }],
    historyMessages: [
      {
        role: "user",
        content: [{ type: "text", text: "看看工作区里有哪些文件。" }],
        timestamp: now - 6000,
      },
      {
        role: "assistant",
        content: [
          { type: "text", text: "我看一下。" },
          { type: "toolCall", id: "exec-1", name: "exec", arguments: { command: "ls" } },
        ],
        stopReason: "toolUse",
        timestamp: now - 5000,
      },
      {
        role: "toolResult",
        toolCallId: "exec-1",
        toolName: "exec",
        content: "notes.md\nplan.md\nsrc",
        timestamp: now - 4000,
      },
      {
        role: "assistant",
        model: "gpt-5.5",
        provider: "openai",
        content: [{ type: "text", text: "工作区里有 notes.md、plan.md 和 src 目录。" }],
        stopReason: "stop",
        timestamp: now - 3000,
      },
    ],
  },
  async prepare({ page }) {
    // Blocked legacy injection files (200, empty body), laolao-cle-stage.css included: the
    // title-row glyph, status line and their styles can then only come from the native
    // ui/src/lib/cle-signature boot and ui/src/styles/boot/659-cle-stage.css.
    await page.route(/\/laolao-cle-(?:stage|space)\.(?:js|css)(?:\?|$)/, (route) =>
      route.fulfill({
        status: 200,
        contentType: /\.css(?:\?|$)/.test(route.request().url()) ? "text/css" : "text/javascript",
        body: "",
      }),
    );
  },
  async setup({ page }) {
    const summary = page.locator("details.pinkie-process > .pinkie-process__summary").first();
    await summary.waitFor({ state: "visible", timeout: 30_000 });
    await summary.locator(":scope > .cle-glyph").waitFor({ state: "visible", timeout: 15_000 });
    await summary.locator(":scope > .cle-status").waitFor({ state: "visible", timeout: 15_000 });
    const owner = await page.evaluate(() => {
      const w = /** @type {Record<string, any>} */ (window);
      return {
        guard: w["__laolaoCleStage"] === true,
        bridge: typeof w["__cleStage"]?.run === "object",
      };
    });
    assert.deepEqual(owner, { guard: true, bridge: true }, "native cle-stage boot did not install");
    const card = await page.evaluate(() => {
      const el = document.querySelector("details.pinkie-process");
      const cs = el ? getComputedStyle(el) : null;
      return cs
        ? { border: cs.borderTopWidth, image: cs.backgroundImage, shadow: cs.boxShadow }
        : null;
    });
    assert.deepEqual(
      card,
      { border: "0px", image: "none", shadow: "none" },
      "process card frame is back (card -> line override lost)",
    );
    await summary.scrollIntoViewIfNeeded();
  },
});
