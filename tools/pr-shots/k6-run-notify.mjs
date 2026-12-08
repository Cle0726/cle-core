// K6-15b run-notify parity: the one-time notification ask ("碧琪做完事，要不要敲敲你？")
// above the composer after a 60-second run, drawn by the native chat pane
// (ui/src/pages/chat/run-notify-ask.ts + chat-pane.ts) and the running mark in
// the sidebar.
//
// Blocked legacy injection (coordinator rule 12-07 17:32, every K6 migration):
//   laolao-run-notify.js   (and .css, should one ever ship)
// is answered with an empty 200 so the shot shows only what the native code
// draws. captureShots runs `setup` after the first navigation, so the route is
// installed there and the page reloaded once.
//
// Scene data (kx1 review 12-07 20:50): the run is bound to the sidebar row's own
// session key, and sessions.list reports that row as still running
// (hasActiveRun: true), so the 30-second quiet check never rules the turn
// interrupted. The 61-second fast-forward is split into steps with a lifecycle
// heartbeat between them, so the turn stays live while the clock moves.
import assert from "node:assert/strict";
import { captureShots } from "./lib.mjs";

const BLOCKED = /\/laolao-run-notify\.(?:js|css)(?:\?|$)/;
const sessionKey = "agent:project:dashboard:current";
const runId = "shot-run-1";
const now = Date.now();
const sessionRow = {
  key: sessionKey,
  agentId: "project",
  kind: "direct",
  label: "销售数据整理",
  displayName: "销售数据整理",
  model: "gpt-5.5",
  modelProvider: "openai",
  lastMessagePreview: "把这个月的销售数据整理成一张表。",
  hasActiveRun: true,
  status: "running",
  updatedAt: now,
};

await captureShots({
  name: "k6-run-notify",
  route: "/chat",
  scenario: {
    assistantName: "Pinkie",
    sessionKey,
    models: [{ provider: "openai", id: "gpt-5.5", name: "GPT-5.5" }],
    methodResponses: {
      "sessions.list": {
        count: 1,
        defaults: { model: "gpt-5.5", modelProvider: "openai", contextTokens: null },
        path: "",
        ts: now,
        sessions: [sessionRow],
      },
    },
    historyMessages: [
      {
        role: "user",
        content: [{ type: "text", text: "把这个月的销售数据整理成一张表。" }],
        timestamp: now - 3000,
      },
    ],
  },
  setup: async ({ page, gateway, width }) => {
    const blocked = new Set();
    await page.route(BLOCKED, (route) => {
      blocked.add(new URL(route.request().url()).pathname);
      const css = route.request().url().includes(".css");
      return route.fulfill({
        status: 200,
        contentType: css ? "text/css" : "text/javascript",
        body: "",
      });
    });
    // Headless Chromium reports "denied"; the ask only appears while undecided.
    await page.addInitScript(() => {
      localStorage.removeItem("pinkie.runNotify.permissionAsked.v1");
      if (typeof Notification === "function") {
        Object.defineProperty(Notification, "permission", { get: () => "default" });
      }
    });
    await page.clock.install();
    await page.reload();
    await page.locator(".agent-chat__input textarea").waitFor({ timeout: 30000 });
    const beat = () =>
      gateway.emitGatewayEvent("agent", {
        runId,
        sessionKey,
        stream: "lifecycle",
        data: { phase: "start" },
      });
    await beat();
    // An empty assistant delta makes the pane own the run (chatRunId) with an empty stream, so the
    // live process card and its "思考中" line are drawn every time instead of depending on when
    // sessions.list's hasActiveRun lands (1440-light / 820-light once shot without it).
    await gateway.emitGatewayEvent("chat", {
      runId,
      sessionKey,
      state: "delta",
      message: { role: "assistant", content: [{ type: "text", text: "" }] },
    });
    // 61 s in 10-second steps with a heartbeat each time: never 30 s of silence.
    for (const step of [10_000, 10_000, 10_000, 10_000, 10_000, 11_000]) {
      await page.clock.fastForward(step);
      await beat();
    }
    await page.locator(".pk-notify-ask").waitFor({ timeout: 15000 });
    // In Pinkie mode the visible session list is laolao-session-list.js's (#laolao-session-manager);
    // the native AppSidebar row that carries the native mark stays hidden until K6-2d replaces that
    // list. While laolao-run-notify.js ships it keeps painting the visible rows (run-notify-global.ts
    // gives way at DOMContentLoaded), so here the native row is checked, not the visible one.
    await page.waitForFunction(
      (key) =>
        [...document.querySelectorAll(`.sidebar-recent-session[data-session-key="${key}"]`)].some(
          (row) =>
            !row.closest("#laolao-session-manager") &&
            row.getAttribute("data-pinkie-run") === "running",
        ),
      sessionKey,
      { timeout: 15000 },
    );
    // kx1 14:25Z: the shot must show the visible row with its running circle, not the list's
    // "正在读取…" placeholder. 820 collapses the sidebar, so only wide viewports check it.
    if (width >= 1000) {
      const visibleRowRunning = (key) => {
        const list = document.querySelector("#laolao-session-manager");
        if (!list || list.textContent.includes("正在读取")) {
          return false;
        }
        const row = [...list.querySelectorAll(`.session-row-host[data-session-key="${key}"]`)].find(
          (node) => node.getClientRects().length > 0,
        );
        const circle = row?.querySelector(".pinkie-session-status--running");
        return Boolean(
          row?.textContent?.includes("销售数据整理") && circle?.getClientRects().length,
        );
      };
      try {
        await page.waitForFunction(visibleRowRunning, sessionKey, { timeout: 15000 });
      } catch (error) {
        const sidebar = await page.evaluate(
          () =>
            document.querySelector("#laolao-session-manager")?.textContent ??
            "(#laolao-session-manager missing)",
        );
        throw new Error(
          `k6-run-notify ${width}: visible sidebar row "销售数据整理" with its running circle never appeared; sidebar text:\n${sidebar}`,
          { cause: error },
        );
      }
    }
    // kx1 12-07 point 1: every shot shows the live "思考中 1分x秒" status line (1440-light once
    // shot before the stage had drawn it). Wait for a visible one at every size.
    try {
      await page.waitForFunction(
        () =>
          [...document.querySelectorAll(".chat-thread .cle-status")].some(
            (node) => node.getClientRects().length > 0 && node.textContent.includes("思考中"),
          ),
        undefined,
        { timeout: 15000 },
      );
    } catch (error) {
      const thread = await page.evaluate(() => {
        const pane = document.querySelector("openclaw-chat-pane")?.state;
        return JSON.stringify({
          cards: [...document.querySelectorAll(".chat-group--process")].map((card) => ({
            live: card.querySelector("details")?.dataset.live,
            status: [...card.querySelectorAll(".cle-status")].map((node) => node.textContent),
            summary: card.querySelector(".pinkie-process__summary")?.textContent?.trim(),
          })),
          runId: pane?.chatRunId ?? null,
          stream: pane?.chatStream ?? null,
          groups: document.querySelectorAll(".chat-thread .chat-group").length,
        });
      });
      throw new Error(
        `k6-run-notify ${width}: visible "思考中" status line never appeared; thread text:\n${thread}`,
        { cause: error },
      );
    }
    const interrupted = await page.getByText("这一轮中断了").count();
    assert.equal(interrupted, 0, "the turn must still be live, not interrupted");
    // #486 (04:22): native publishes the legacy names the shell and other injections read.
    const globals = await page.evaluate(
      ([api, permission]) => ({
        native: Boolean(window[api]?.[Symbol.for("cle-core.run-notify.native")]),
        decide: typeof window[api]?.decide,
        permission: typeof window[permission],
      }),
      ["__pinkieRunNotify", "__pinkieNotifyPermission"],
    );
    assert.deepEqual(globals, { native: true, decide: "function", permission: "function" });
    if (blocked.size === 0) {
      console.warn("k6-run-notify: laolao-run-notify.js was never requested");
    } else {
      console.log(`k6-run-notify: blocked ${[...blocked].join(", ")}`);
    }
  },
});
