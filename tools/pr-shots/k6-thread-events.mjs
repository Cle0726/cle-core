// K8-1 / K6: session_replaced notices in the chat thread -- the already-merged
// ThreadEventsClient (lib/thread-events/thread-events-client.ts, #142) wired
// from main.ts via thread-events-boot.ts as Pinkie.threadEvents, in place of
// laolao-thread-events.js.
//
// Pinkie mode, 1440 and 820, day / night:
//   k6-thread-events-*  the open chat after
//     1. thread.events.replay answered with a snapshot holding a
//        session_replaced (compaction) envelope, and
//     2. a live thread.event (midnight_rollover) pushed by the gateway;
//   both rows show as .pk-thread-notice under [data-pinkie-compaction].
//
// Legacy injection blocked (17:32 rule): every request for
//   laolao-thread-events.js
// (it has no .css) is answered with an empty 200. The script fails unless it
// was requested and blocked, Pinkie.threadEvents is the cle-core bridge (it
// has dispose()), replay was asked for the open session and synchronized it,
// and both notices rendered under the real host in sequence order.
//
// Timing (same as the legacy injection, see #536 run 48013652781): the first
// replay can answer before Lit has rendered [data-pinkie-compaction], so that
// first paint lands on the .chat-thread fallback and nothing repaints it. The
// script therefore waits for the host and a synchronized state first, then
// pushes the live envelope; ingesting it repaints every notice into the host.
import { captureShots } from "./lib.mjs";

const now = Date.now();
const sessionKey = "agent:main:dashboard:current";
const BLOCKED = ["laolao-thread-events.js"];
const BLOCKED_RE = /\/laolao-thread-events\.(?:js|css)(?:\?|$)/;
const HOST = "[data-pinkie-compaction]";
const NOTICE = `${HOST} .pk-thread-notices .pk-thread-notice`;

function envelope(sequence, reason, at) {
  return {
    id: `ev-${sequence}`,
    sequence,
    threadId: sessionKey,
    kind: "session_replaced",
    at,
    payload: {
      reason,
      previousSessionKey: `${sessionKey}:prev-${sequence}`,
      newSessionKey: sessionKey,
    },
  };
}

const scenario = {
  assistantName: "Pinkie",
  sessionKey,
  models: [{ provider: "openai", id: "gpt-5.5", name: "GPT-5.5" }],
  historyMessages: [
    {
      role: "user",
      content: [{ type: "text", text: "接着昨天的整理继续。" }],
      timestamp: now - 130_000,
    },
    {
      role: "assistant",
      model: "gpt-5.5",
      provider: "openai",
      content: [{ type: "text", text: "好的，上下文压缩过一次，已经接到新记录里继续。" }],
      stopReason: "stop",
      timestamp: now - 120_000,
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
    // First replay for a cursor-less thread: the gateway's evicted-window
    // snapshot, holding one compaction replacement.
    "thread.events.replay": {
      synchronized: true,
      mode: "snapshot",
      snapshotSequence: 2,
      events: [envelope(2, "compaction", now - 110_000)],
    },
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
          label: "整理笔记",
          displayName: "整理笔记",
          model: "gpt-5.5",
          modelProvider: "openai",
          lastMessagePreview: "已经接到新记录里继续。",
          updatedAt: now,
        },
      ],
    },
  },
};

const blocked = new Set();

await captureShots({
  name: "k6-thread-events",
  route: "chat",
  scenario,
  async prepare({ page }) {
    blocked.clear();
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
  async setup({ page, gateway }) {
    await page
      .getByText("好的，上下文压缩过一次，已经接到新记录里继续。", { exact: true })
      .first()
      .waitFor({ timeout: 30_000 });

    const missing = BLOCKED.filter((file) => !blocked.has(file));
    if (missing.length) {
      throw new Error(`legacy injection not requested/blocked: ${missing.join(", ")}`);
    }
    const native = await page.evaluate(
      () => typeof globalThis.Pinkie?.threadEvents?.dispose === "function",
    );
    if (!native) {
      throw new Error("Pinkie.threadEvents is not the cle-core bridge");
    }

    // 1. The host for the open session is in the DOM (an empty, unstyled div
    //    in chat-thread.ts, so no visibility check).
    await page
      .waitForFunction(
        ({ host, key }) =>
          [...document.querySelectorAll(host)].some(
            (node) => node.dataset.pinkieCompaction === key,
          ),
        { host: HOST, key: sessionKey },
        { timeout: 30_000 },
      )
      .catch(async () => {
        const hostKeys = await page.evaluate(
          (host) =>
            [...document.querySelectorAll(host)].map((node) => node.dataset.pinkieCompaction),
          HOST,
        );
        throw new Error(`no ${HOST} host for ${sessionKey}: ${JSON.stringify(hostKeys)}`);
      });

    // 2. The snapshot replay has synchronized it. If the boot has not asked
    //    for a replay of this session yet, ask once through the bridge's own
    //    sync() (no re-dispatched events, no observers).
    const asked = async () =>
      (await gateway.getRequests("thread.events.replay")).some(
        (request) => request.params?.threadId === sessionKey,
      );
    if (!(await asked())) {
      console.log(`[k6-thread-events] no replay for ${sessionKey} yet; calling sync()`);
      await page.evaluate((key) => globalThis.Pinkie.threadEvents.sync(key), sessionKey);
    }
    await page
      .waitForFunction(
        (key) => globalThis.Pinkie.threadEvents.getState(key)?.synchronized === true,
        sessionKey,
        { timeout: 15_000 },
      )
      .catch(async () => {
        const synchronized = await page.evaluate(
          (key) => globalThis.Pinkie.threadEvents.getState(key)?.synchronized ?? null,
          sessionKey,
        );
        throw new Error(`${sessionKey} not synchronized: ${JSON.stringify(synchronized)}`);
      });
    const replays = await gateway.getRequests("thread.events.replay");
    if (!replays.some((request) => request.params?.threadId === sessionKey)) {
      throw new Error("thread.events.replay was not asked for the open session");
    }

    // A live envelope pushed by the gateway; ingesting it repaints both
    // notices into the host.
    await gateway.emitGatewayEvent("thread.event", envelope(3, "midnight_rollover", now - 5_000));
    await page.waitForFunction((sel) => document.querySelectorAll(sel).length === 2, NOTICE, {
      timeout: 10_000,
    });
    const rows = await page.$$eval(NOTICE, (nodes) =>
      nodes.map((node) => `${node.dataset.threadSeq}:${node.dataset.replaceReason}`),
    );
    if (rows.join(",") !== "2:compaction,3:midnight_rollover") {
      throw new Error(`unexpected notices: ${rows.join(",")}`);
    }
    const boxes = await page.evaluate(() => document.querySelectorAll(".pk-thread-notices").length);
    console.log(`[k6-thread-events] .pk-thread-notices boxes on page: ${boxes}`);
    await page.locator(NOTICE).last().scrollIntoViewIfNeeded();
    await page.waitForTimeout(400);
  },
});
