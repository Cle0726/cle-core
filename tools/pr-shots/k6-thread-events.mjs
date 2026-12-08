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
// has dispose()), replay was asked for the open session, and both notices
// rendered in sequence order.
//
// TEMP DIAGNOSTIC (kx1 review @8cf8f009, 820 never shows a notice): first a
// control pass with the legacy injection loaded and the native boot made
// inert (Pinkie.threadEvents pre-set to undefined: the boot checks hasOwn,
// the injection checks truthiness), then the native pass. Both log what the
// session key sources, hosts, state and replay requests looked like.
import { captureShots } from "./lib.mjs";

const now = Date.now();
const sessionKey = "agent:main:dashboard:current";
const BLOCKED = ["laolao-thread-events.js"];
const BLOCKED_RE = /\/laolao-thread-events\.(?:js|css)(?:\?|$)/;
const NOTICE = "[data-pinkie-compaction] .pk-thread-notices .pk-thread-notice";
const ANY_NOTICE = ".pk-thread-notice";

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

// TEMP DIAGNOSTIC: event / notice timeline, recorded from before any page script.
function installProbe() {
  const t0 = performance.now();
  const log = (globalThis.shotProbe = []);
  const keyNow = () => {
    const pane = document.querySelector("openclaw-chat-pane");
    const row = document.querySelector(".sidebar-recent-session--active[data-session-key]");
    return `url=${new URLSearchParams(location.search).get("session") || ""}|pane=${pane ? (pane.state?.sessionKey ?? "(no state)") : "(none)"}|row=${row?.dataset.sessionKey ?? ""}`;
  };
  const push = (what) => log.push(`${Math.round(performance.now() - t0)}ms ${what} ${keyNow()}`);
  for (const name of [
    "pinkie:sidebar-gateway-ready",
    "pinkie:sidebar-gateway-lost",
    "pinkie:gateway-reconnected",
    "pinkie:session-selected",
    "pinkie:thread-events-updated",
  ]) {
    addEventListener(name, () => push(name));
  }
  addEventListener("DOMContentLoaded", () => {
    push("DOMContentLoaded");
    new MutationObserver((records) => {
      for (const record of records) {
        for (const node of record.addedNodes) {
          if (
            node.nodeType === 1 &&
            node.matches?.(".pk-thread-notices, [data-pinkie-compaction]")
          ) {
            push(`+${node.className} host=${node.parentElement?.className ?? ""}`);
          }
        }
        for (const node of record.removedNodes) {
          if (
            node.nodeType === 1 &&
            (node.matches?.(".pk-thread-notices, [data-pinkie-compaction]") ||
              node.querySelector?.(".pk-thread-notices"))
          ) {
            push(`-${node.className}`);
          }
        }
      }
    }).observe(document.documentElement, { childList: true, subtree: true });
  });
}

async function diagnose(page, gateway, label) {
  const dom = await page.evaluate((key) => {
    const pane = document.querySelector("openclaw-chat-pane");
    const row = document.querySelector(".sidebar-recent-session--active[data-session-key]");
    const te = globalThis.Pinkie?.threadEvents;
    const readState = () => {
      try {
        const raw = te?.getState?.(key);
        return raw
          ? { synchronized: raw.synchronized, events: raw.events?.length ?? null }
          : (raw ?? null);
      } catch (error) {
        return String(error);
      }
    };
    const state = readState();
    return {
      search: location.search,
      panes: document.querySelectorAll("openclaw-chat-pane").length,
      paneStateKey: pane ? (pane.state?.sessionKey ?? "(no state)") : "(none)",
      activeRow: row?.dataset.sessionKey ?? "",
      hosts: [...document.querySelectorAll("[data-pinkie-compaction]")].map(
        (node) => node.dataset.pinkieCompaction,
      ),
      boxes: document.querySelectorAll(".pk-thread-notices").length,
      notices: document.querySelectorAll(".pk-thread-notice").length,
      bridge: te ? (typeof te.dispose === "function" ? "native" : "legacy") : "none",
      state,
      gwRequest: typeof Reflect.get(globalThis, "__laolaoSidebar")?.gwRequest,
      conn: Reflect.get(globalThis, "__pinkieRunStatus")?.state?.conn ?? null,
      probe: globalThis.shotProbe ?? [],
    };
  }, sessionKey);
  const replays = await gateway.getRequests("thread.events.replay");
  const fallback = await gateway.getRequests("pinkie.thread.events");
  console.log(
    `[diag ${label}] ${JSON.stringify({ ...dom, probe: undefined, replays: replays.length, replayParams: replays.map((r) => r.params ?? r), fallback: fallback.length })}`,
  );
  for (const line of dom.probe) {
    console.log(`[diag ${label}]   ${line}`);
  }
}

async function kick(page, label) {
  await page.evaluate(() => dispatchEvent(new Event("pinkie:session-selected")));
  const shown = await page
    .locator(NOTICE)
    .first()
    .waitFor({ timeout: 5_000 })
    .then(() => true)
    .catch(() => false);
  console.log(
    `[diag ${label}] after pinkie:session-selected: notice ${shown ? "shown" : "still missing"}`,
  );
}

// Control: legacy injection on, native boot inert.
await captureShots({
  name: "k6-thread-events-control",
  route: "chat",
  scenario,
  widths: [820, 1440],
  themes: ["light"],
  async prepare({ page }) {
    await page.addInitScript(installProbe);
    await page.addInitScript(() => {
      globalThis.Pinkie = globalThis.Pinkie || {};
      globalThis.Pinkie.threadEvents = undefined;
    });
  },
  async setup({ page, gateway, width }) {
    const label = `control ${width}`;
    await page
      .getByText("好的，上下文压缩过一次，已经接到新记录里继续。", { exact: true })
      .first()
      .waitFor({ timeout: 30_000 });
    const shown = await page
      .locator(ANY_NOTICE)
      .first()
      .waitFor({ timeout: 15_000 })
      .then(() => true)
      .catch(() => false);
    console.log(`[diag ${label}] legacy notice ${shown ? "shown" : "missing"}`);
    await diagnose(page, gateway, label);
    if (!shown) {
      await kick(page, label);
    }
  },
});

const blocked = new Set();

await captureShots({
  name: "k6-thread-events",
  route: "chat",
  scenario,
  async prepare({ page }) {
    blocked.clear();
    await page.addInitScript(installProbe);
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
  async setup({ page, gateway, width, theme }) {
    const label = `native ${width} ${theme}`;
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

    // Snapshot replay from install / gateway-ready.
    try {
      await page.locator(NOTICE).first().waitFor({ timeout: 30_000 });
    } catch (error) {
      await diagnose(page, gateway, label);
      await kick(page, label);
      throw error;
    }
    await diagnose(page, gateway, label);
    const asked = await page.evaluate(
      (key) => globalThis.Pinkie.threadEvents.getState(key).synchronized,
      sessionKey,
    );
    if (!asked) {
      throw new Error("thread.events.replay did not synchronize the open session");
    }

    // A live envelope pushed by the gateway.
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
    await page.locator(NOTICE).last().scrollIntoViewIfNeeded();
    await page.waitForTimeout(400);
  },
});
