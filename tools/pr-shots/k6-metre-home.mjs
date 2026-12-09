// Run with: node --import tsx tools/pr-shots/k6-metre-home.mjs --out shots
// K6: Metre empty-state prompt line + page entrance migrated from
// laolao-metre-home.js into cle-core (ui/src/lib/metre-home/metre-home-boot.ts,
// wired in ui/src/main.ts). The installed Pinkie bundle still ships the legacy
// injection, so before navigation this file is answered with 200 and an empty
// body (see stubLegacyInjection):
//   - laolao-metre-home.js
// (the injection has no stylesheet of its own; the line's styles stay in
// laolao-metre-skin.css, which is not part of this migration). No other
// injection is blocked. Every shot asserts the native boot owns
// window.__pinkieMetreHome and that the line shown comes from the typed bank.
import assert from "node:assert/strict";
import { stripMarks } from "../../ui/src/lib/metre-home/metre-home.ts";
import { listAllMetrePrompts } from "../../ui/src/lib/metre-prompts/metre-prompts.ts";
import { captureShots } from "./lib.mjs";

// Pinkie mode only: Metre mode, its skin and the welcome page are Pinkie injections.
if ((process.env.SHOTS_MODE || "pinkie") !== "pinkie") {
  throw new Error("k6-metre-home.mjs needs SHOTS_MODE=pinkie");
}

const SESSION = "agent:metre:main";
// The native boot publishes itself here (the injection's run-once guard).
const HOME_KEY = "__pinkieMetreHome";
const BANK = new Set(listAllMetrePrompts().map((entry) => stripMarks(entry.text)));

const scenario = {
  assistantName: "Metre",
  // The mode switcher derives the mode from the session key (agent:metre:* = Metre),
  // ahead of laolao:active-mode; empty history keeps the welcome page up.
  sessionKey: SESSION,
  historyMessages: [],
  methodResponses: {
    "skills.status": {
      workspaceDir: "/mock/workspace",
      managedSkillsDir: "/mock/skills",
      skills: [],
    },
    "pinkie.session.lineage": { children: {}, states: {}, away: {} },
    "pinkie.session.title.metadata": { rows: {} },
    "exec.approval.list": { approvals: [] },
    "plugin.approval.list": { approvals: [] },
    // laolao-metre-lock.js: unlocked, so no lock curtain covers the page.
    "pinkie.guard.metreStatus": { locked: false },
    // No egg data: the line is always a bank prompt, never invented.
    "pinkie.metre.today": { ok: true },
  },
};

async function stubLegacyInjection({ page }) {
  await page.route("**/laolao-metre-home.js*", (route) =>
    route.fulfill({ status: 200, contentType: "text/javascript", body: "" }),
  );
}

await captureShots({
  name: "k6-metre-home",
  route: "chat",
  scenario,
  prepare: stubLegacyInjection,
  setup: async ({ page, gateway }) => {
    await page.locator('html[data-laolao-mode="metre"]').waitFor({ timeout: 30_000 });
    const line = page.locator(".agent-chat__welcome .pk-metre-prompt .pk-metre-prompt__text");
    await line.waitFor({ timeout: 30_000 });
    // Native boot, not the legacy object: only createMetreHome's instance has attach().
    const native = await page.evaluate(
      (slot) => typeof window[slot]?.attach === "function",
      HOME_KEY,
    );
    assert.equal(native, true, "native metre-home boot should own window.__pinkieMetreHome");
    const { kind, key, text } = await page.evaluate((slot) => {
      const current = window[slot]?.current;
      return { kind: current?.kind ?? "", key: current?.key ?? "", text: current?.text ?? "" };
    }, HOME_KEY);
    assert.equal(kind, "prompt");
    // key is the bank sentence as written; text is what is shown (glosses dropped, name filled).
    assert.ok(BANK.has(stripMarks(key)), `line should come from the typed bank: ${key}`);
    assert.equal(
      (await line.getAttribute("aria-label")) || "",
      stripMarks(text),
      "the rendered line should be the current prompt",
    );
    await gateway.waitForRequest("pinkie.metre.today");
  },
});
