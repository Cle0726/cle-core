// Run with: node --import tsx tools/pr-shots/k6-stream-fx.mjs --out shots
// K6: streaming cursor migrated from laolao-stream-fx.js into cle-core. The
// host now renders data-pinkie-streaming + .pinkie-stream-cursor in the
// streaming bubble template (chat-message.ts) instead of a MutationObserver.
// The installed Pinkie bundle still ships the legacy injection, so
// laolao-stream-fx.js is stubbed (200, empty body) before navigation.
import assert from "node:assert/strict";
import { captureShots } from "./lib.mjs";

if ((process.env.SHOTS_MODE || "pinkie") !== "pinkie") {
  throw new Error("k6-stream-fx.mjs needs SHOTS_MODE=pinkie");
}

const now = Date.now();
const sessionKey = "agent:project:dashboard:current";
const sessionsList = (runState) => ({
  count: 1,
  defaults: { model: "gpt-5.5", modelProvider: "openai", contextTokens: null },
  path: "",
  ts: now,
  sessions: [
    {
      key: sessionKey,
      agentId: "project",
      kind: "direct",
      label: "本周进度",
      displayName: "本周进度",
      model: "gpt-5.5",
      modelProvider: "openai",
      lastMessagePreview: "好的，这周主要完成了接线、单测和截图三件事。",
      updatedAt: now,
      ...runState,
    },
  ],
});
const scenario = {
  assistantName: "Pinkie",
  sessionKey,
  models: [{ provider: "openai", id: "gpt-5.5", name: "GPT-5.5" }],
  historyMessages: [
    {
      role: "user",
      content: [{ type: "text", text: "帮我把这周的进度写成三句话。" }],
      timestamp: now - 6000,
    },
    {
      role: "assistant",
      model: "gpt-5.5",
      provider: "openai",
      content: [{ type: "text", text: "好的，这周主要完成了接线、单测和截图三件事。" }],
      stopReason: "stop",
      timestamp: now - 5000,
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
    "exec.approval.list": { approvals: [] },
    "plugin.approval.list": { approvals: [] },
    // The streaming bubble must outlive the capture (CI run 47978452796 found
    // 0 cursors: the turn was ended ~0.5s after the delta). Two pollers end it:
    // - host reconcileChatRunFromSessionRow: the default mock row says
    //   `status: "done", hasActiveRun: false`. A row with neither field is "no
    //   terminal status yet" (and keeps the composer idle before send, which a
    //   static `hasActiveRun: true` would not).
    // - legacy laolao-resume.js reconcileQueuedBusyIdle probes
    //   `sessions.list({limit: 1000})` and forces idle unless
    //   `hasActiveRun === true`. The real gateway reports the run as active
    //   while it streams, so that probe gets the active row.
    "sessions.list": {
      cases: [
        {
          match: { limit: 1000 },
          response: sessionsList({ hasActiveRun: true, status: "running" }),
        },
        { response: sessionsList({}) },
      ],
    },
  },
};

async function stubLegacyInjection({ page }) {
  await page.route("**/laolao-stream-fx.js*", (route) =>
    route.fulfill({ status: 200, contentType: "text/javascript", body: "" }),
  );
}

const STREAMING = '.chat-bubble.streaming[data-pinkie-streaming="true"]';

await captureShots({
  name: "k6-stream-fx",
  route: "chat",
  scenario,
  prepare: stubLegacyInjection,
  setup: async ({ page, gateway }) => {
    await page.locator(".chat-group.assistant .chat-text").first().waitFor({ timeout: 30_000 });
    await page.locator("#laolao-session-manager").waitFor({ timeout: 30_000 });
    await page.locator("#laolao-splash").waitFor({ state: "hidden", timeout: 30_000 });

    await gateway.deferNext("chat.send");
    await page.locator(".agent-chat__input textarea").fill("再补一句下周计划。");
    await page.locator(".agent-chat__input .chat-send-btn").click();
    const request = await gateway.waitForRequest("chat.send");
    const text = "下周先把剩下的注入逐个迁完，再统一核一遍截图";
    await gateway.emitGatewayEvent("chat", {
      deltaText: text,
      message: { content: [{ text, type: "text" }], role: "assistant", timestamp: Date.now() },
      runId: request.params.idempotencyKey,
      sessionKey,
      state: "delta",
    });
    await page.locator(STREAMING).first().waitFor({ timeout: 30_000 });

    const visibleCursors = (selector) =>
      [...document.querySelectorAll(`${selector} .pinkie-stream-cursor`)]
        .filter((node) => getComputedStyle(node).display !== "none")
        .map((node) => ({
          native: node.hasAttribute("data-cle-cursor"),
          last: node.parentElement?.lastElementChild === node,
          width: node.getBoundingClientRect().width,
        }));
    const before = await page.evaluate(
      `(${visibleCursors.toString()})(${JSON.stringify(STREAMING)})`,
    );
    assert.equal(before.length, 1, JSON.stringify(before));
    assert.equal(before[0].native, true, "cursor must come from the host template");
    assert.equal(before[0].last, true, "cursor must be the bubble's last element");
    assert.ok(before[0].width > 0, `cursor must be styled: ${JSON.stringify(before)}`);

    // Coexistence: a cursor appended by the legacy injection after ours stays hidden.
    const legacyHidden = await page.evaluate((sel) => {
      const bubble = document.querySelector(sel);
      const legacy = document.createElement("span");
      legacy.className = "pinkie-stream-cursor";
      bubble.appendChild(legacy);
      const hidden = getComputedStyle(legacy).display === "none";
      legacy.remove();
      return hidden;
    }, STREAMING);
    assert.equal(legacyHidden, true, "a legacy cursor after the native one must be hidden");

    await page.locator(STREAMING).first().scrollIntoViewIfNeeded();
  },
});
