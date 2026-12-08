// Run with: node --import tsx tools/pr-shots/k6-cle-stage.mjs --out shots
// K6: the C.le. signature step line on the work-process card. laolao-cle-forms.js
// (with stage / space / ink / kit / classic / steps) was migrated by #70 into
// ui/src/lib/cle-signature/, but nothing in the live page imported it. Now
// cle-stage-boot.ts installs it from main.ts (+ styles/cle-stage.css).
//
// Blocked in Pinkie mode, before the first load: every request for
//   laolao-cle-stage.js / .css and laolao-cle-{space,ink,forms,kit,classic,steps}.js
// is answered with an empty 200, so the step line in the picture is the native one.
// The script fails unless laolao-cle-stage.js and .css were requested and blocked,
// and unless Pinkie.cleStage is the native controller holding the shared
// window.__laolaoCleStage guard. 1440 / 820, day / night.
import assert from "node:assert/strict";
import { captureShots } from "./lib.mjs";

const now = Date.now();
const BLOCKED_RE = /\/laolao-cle-(stage|space|ink|forms|kit|classic|steps)\.(js|css)(?:\?|$)/;
const REQUIRED = ["laolao-cle-stage.js", "laolao-cle-stage.css"];
let blocked = new Set();

await captureShots({
  name: "k6-cle-stage",
  route: "/chat",
  scenario: {
    assistantName: "Pinkie",
    sessionKey: "agent:chat:main",
    models: [{ provider: "openai", id: "gpt-5.5", name: "GPT-5.5" }],
    historyMessages: [
      {
        role: "user",
        content: [{ type: "text", text: "上海今天天气怎么样？" }],
        timestamp: now - 6000,
      },
      {
        role: "assistant",
        content: [
          { type: "text", text: "我查一下。" },
          {
            type: "toolCall",
            id: "search-1",
            name: "web_search",
            arguments: { query: "上海今天天气" },
          },
        ],
        stopReason: "toolUse",
        timestamp: now - 5000,
      },
      {
        role: "toolResult",
        toolCallId: "search-1",
        toolName: "web_search",
        content: "上海：多云，12–17°C，东北风 3 级。",
        timestamp: now - 4000,
      },
      {
        role: "assistant",
        content: [
          {
            type: "toolCall",
            id: "read-1",
            name: "read",
            arguments: { path: "notes/出行.md" },
          },
        ],
        stopReason: "toolUse",
        timestamp: now - 3800,
      },
      {
        role: "toolResult",
        toolCallId: "read-1",
        toolName: "read",
        content: "周三去外滩，记得带伞。",
        timestamp: now - 3600,
      },
      {
        role: "assistant",
        model: "gpt-5.5",
        provider: "openai",
        content: [{ type: "text", text: "上海今天多云，12–17°C，东北风 3 级，出门带件外套就行。" }],
        stopReason: "stop",
        timestamp: now - 3000,
      },
    ],
  },
  async prepare({ page, pinkie }) {
    blocked = new Set();
    if (!pinkie) {
      return;
    }
    await page.route(BLOCKED_RE, (route) => {
      const file = new URL(route.request().url()).pathname.split("/").pop();
      blocked.add(file);
      return route.fulfill({
        status: 200,
        contentType: file.endsWith(".css") ? "text/css" : "text/javascript",
        body: "",
      });
    });
  },
  async setup({ page }) {
    const card = page.locator("details.pinkie-process").first();
    await card.waitFor({ state: "attached", timeout: 30_000 });
    await card.evaluate((el) => {
      el.open = true;
    });
    const status = page.locator("details.pinkie-process .cle-status").first();
    await status.waitFor({ timeout: 30_000 });
    const glyph = page.locator("details.pinkie-process .cle-glyph").first();
    await glyph.waitFor({ timeout: 15_000 });

    const pinkie = (process.env.SHOTS_MODE || "pinkie") === "pinkie";
    if (pinkie) {
      const missing = REQUIRED.filter((file) => !blocked.has(file));
      assert.deepEqual(missing, [], `legacy injection not requested/blocked: ${missing}`);
    }
    const native = await page.evaluate(
      ([guardKey, debugKey]) => ({
        guard: globalThis[guardKey] === true,
        controller:
          typeof globalThis.Pinkie?.cleStage?.schedule === "function" &&
          globalThis.Pinkie.cleStage.started === true,
        debug: typeof globalThis[debugKey] === "object" && "steps" in globalThis[debugKey],
      }),
      ["__laolaoCleStage", "__cleStage"],
    );
    assert.deepEqual(native, { guard: true, controller: true, debug: true }, "native cle-stage");

    const text = (await status.textContent())?.replace(/\s+/g, " ").trim() ?? "";
    const box = await glyph.boundingBox();
    console.log(`k6-cle-stage status: ${JSON.stringify(text)} glyph: ${JSON.stringify(box)}`);
    assert.ok(text, "step line is empty");
    assert.doesNotMatch(text, /\bfor\b|\(top \d+\)/, `step line has English: ${text}`);
    assert.ok(box && box.width > 0 && box.height > 0, "signature glyph not drawn");
    await status.scrollIntoViewIfNeeded();
  },
});
