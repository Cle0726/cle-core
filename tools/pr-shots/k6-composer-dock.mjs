// K6 composer-dock (laolao-composer-dock.js): the shared slot above the chat
// input that the run-status bar and the deep-think work widget dock into, now
// installed by the native ui/src/lib/composer-extensions/composer-dock-boot.ts
// from main.ts under the existing window.__pinkieComposerDock name. Day /
// night, 1440 / 820.
// Run with:
//   node --import tsx tools/pr-shots/k6-composer-dock.mjs --out shots
//
// Blocked in Pinkie mode: laolao-composer-dock.js (answered with an empty
// 200). A run is started over the mock gateway (agent lifecycle start + a tool
// call), so laolao-run-status.js shows its bar and hands it to the dock. Every
// shot asserts:
//  - __pinkieComposerDock is the native accessor (the injection assigns a
//    plain object);
//  - the composer shell carries data-pinkie-composer-dock with a reserved
//    --pinkie-composer-dock-space (Pinkie mode: > 0, from the real bar);
//  - the run bar sits on the input's left edge, 6px above it.
//
// In e2e mode (no Pinkie bundle, so no run-status injection) a stand-in
// .pk-run bar is handed to the dock the same way, which checks the main.ts
// wiring end to end.
import assert from "node:assert/strict";
import { captureShots } from "./lib.mjs";

const BLOCKED = /\/laolao-composer-dock\.js(?:\?|$)/;
const now = Date.now();
const sessionKey = "agent:main:main";
const runId = "run-dock";

const scenario = {
  sessionKey,
  models: [{ provider: "openai", id: "gpt-5.5", name: "GPT-5.5" }],
  historyMessages: [
    {
      role: "user",
      content: [{ type: "text", text: "把这周的周报整理一下。" }],
      timestamp: now - 6000,
    },
  ],
  methodResponses: {
    "pinkie.session.lineage": { children: {}, states: {}, away: {} },
    "pinkie.session.title.metadata": { rows: {} },
    "pinkie.run.status": { active: true, runId },
    "sessions.list": {
      count: 1,
      defaults: { model: "gpt-5.5", modelProvider: "openai", contextTokens: null },
      path: "",
      ts: now,
      sessions: [
        {
          key: sessionKey,
          agentId: "main",
          kind: "direct",
          label: "整理周报",
          displayName: "整理周报",
          model: "gpt-5.5",
          modelProvider: "openai",
          lastMessagePreview: "把这周的周报整理一下。",
          hasActiveRun: true,
          updatedAt: now,
        },
      ],
    },
  },
};

async function startRun(gateway) {
  await gateway.emitGatewayEvent("agent", {
    sessionKey,
    runId,
    stream: "lifecycle",
    data: { phase: "start" },
  });
  await gateway.emitGatewayEvent("agent", {
    sessionKey,
    runId,
    stream: "tool",
    data: { phase: "start", name: "read", args: { path: "notes/week.md" } },
  });
}

// e2e fallback: no run-status injection, so dock a stand-in bar by hand.
async function fakeRunBar(page) {
  await page.locator(".agent-chat__input").first().waitFor({ timeout: 30_000 });
  await page.evaluate(() => {
    const bar = document.createElement("div");
    bar.className = "pk-run";
    bar.dataset.layout = "bar";
    bar.textContent = "碧琪在干活";
    Object.assign(bar.style, {
      position: "fixed",
      height: "34px",
      boxSizing: "border-box",
      padding: "6px 12px",
      borderRadius: "10px",
      background: "var(--card, #fff)",
      border: "1px solid var(--border, #ddd)",
    });
    document.body.append(bar);
    window["__pinkieComposerDock"].track("run", bar, true);
  });
}

async function assertDocked(page, pinkie) {
  await page.waitForFunction(
    () => {
      const bar = document.querySelector(".pk-run");
      const input = document.querySelector(".agent-chat__input");
      const shell = document.querySelector(".agent-chat__composer-shell");
      if (!bar || bar.hidden || !input || !shell?.hasAttribute("data-pinkie-composer-dock")) {
        return false;
      }
      const a = bar.getBoundingClientRect();
      const b = input.getBoundingClientRect();
      return a.height > 0 && Math.abs(a.left - b.left) < 2 && Math.abs(a.bottom - (b.top - 6)) < 2;
    },
    null,
    { timeout: 30_000 },
  );
  const state = await page.evaluate(() => {
    const slot = Object.getOwnPropertyDescriptor(window, "__pinkieComposerDock");
    const shell = document.querySelector(".agent-chat__composer-shell");
    return {
      bridge: slot ? (typeof slot.get === "function" ? "native" : "legacy") : "missing",
      space: shell?.style.getPropertyValue("--pinkie-composer-dock-space") ?? "",
      runText: document.querySelector(".pk-run")?.textContent?.trim() ?? "",
    };
  });
  assert.equal(state.bridge, "native", "__pinkieComposerDock must be the native accessor");
  assert.match(state.space, /^\d+px$/, "the dock reserves its slot on the composer shell");
  if (pinkie) {
    assert.ok(Number.parseInt(state.space, 10) > 0, `reserved space ${state.space}`);
    assert.ok(state.runText.length > 0, "run bar has its status text");
  }
}

await captureShots({
  name: "k6-composer-dock",
  route: "chat",
  scenario,
  async prepare({ page, pinkie }) {
    if (pinkie) {
      await page.route(BLOCKED, (route) =>
        route.fulfill({ status: 200, contentType: "text/javascript", body: "" }),
      );
      await page.addInitScript(() => localStorage.setItem("pinkie.motion.reduce.v1", "1"));
    }
  },
  async setup({ page, gateway }) {
    const pinkie = (process.env.SHOTS_MODE || "pinkie") === "pinkie";
    if (pinkie) {
      await page.locator("#laolao-splash").waitFor({ state: "hidden", timeout: 30_000 });
      await page.locator(".agent-chat__input").first().waitFor({ timeout: 30_000 });
      await startRun(gateway);
    } else {
      await fakeRunBar(page);
    }
    await assertDocked(page, pinkie);
  },
});
