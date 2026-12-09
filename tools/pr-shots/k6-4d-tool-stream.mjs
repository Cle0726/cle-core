import { captureShots } from "./lib.mjs";

// K6-4d: tool-stream kind dots (data-tool-kind colored .chat-tool-dot) + the
// live run indicator on an in-progress tool call. History ends on an
// assistant turn that already ran a search + a read (two different kind-dot
// colors on always-visible chat-tool-msg-summary buttons), then the setup
// sends a follow-up and drives the mock gateway through a live `run_command`
// tool call so the shot also shows the exec-kind dot plus the app's real
// live-run cue.
//
// Earlier drafts of this script waited on `[data-tool-live="1"]` /
// `.chat-tool-live-badge`, markup that only exists in chat-message.ts's
// multi-row "activity group" branch (group.isStreaming === true, reachable
// only from a hand-built MessageGroup in unit tests). The real
// send -> gateway-event -> render pipeline never takes that branch for a
// single in-flight tool call: a live run instead renders through the
// pinkie-process timeline card (chat-timeline-render.ts), whose own
// `.pinkie-process__status[data-live="1"]` (bare mode) / super-pinkie
// `.cle-status` injection (pinkie mode) is the actual on-screen live cue —
// confirmed by dumping the live DOM during a real run. This matches the
// mode-conditional pattern chat-basics.mjs already uses for the same card.
const now = Date.now();
const PINKIE = (process.env.SHOTS_MODE || "pinkie") === "pinkie";

// Coordinator rule (12-07 17:32) for every K6 injection migration: in pinkie
// mode, stub out the legacy injections this PR replaces (200 + empty body), so
// the shots show only what the new native code paints. K6-4d replaces these
// three files; all other skin injections (laolao-cle-stage.js etc.) load as usual.
const BLOCKED_INJECTIONS = [
  ["laolao-tool-stream.js", "application/javascript"],
  ["laolao-tool-stream.css", "text/css"],
  ["laolao-tool-kind.js", "application/javascript"],
];

// Finished pinkie-process cards render as closed <details>; their tool rows
// only lay out once the card is open. In pinkie mode the skin
// (laolao-cle-stage.js shapeRows) additionally folds each run of consecutive
// tool steps behind a `.cle-run` summary button (data-cle-folded hides the
// rows); unfold them the way a user does, by clicking each folded run.
async function openProcessCards(page) {
  await page.locator("details.pinkie-process").first().waitFor({ state: "attached" });
  await page.evaluate(() => {
    for (const node of document.querySelectorAll("details.pinkie-process")) {
      node.open = true;
    }
  });
  if (!PINKIE) {
    return;
  }
  await page.locator(".pinkie-process .cle-run").first().waitFor({ state: "attached" });
  const folded = page.locator('.pinkie-process .cle-run[aria-expanded="false"]');
  for (let guard = 0; guard < 10 && (await folded.count()) > 0; guard += 1) {
    await folded.first().click();
  }
}

// The native marker is visible when it owns decoration. With the real legacy
// script loaded, the native marker gives way to the skin's timeline marker.
// In pinkie mode the live card's run is shaped (and folded) by the skin
// after openProcessCards' one-off pass, and re-renders can fold it again, so
// keep unfolding on every poll until a row of this kind is on screen. Only
// runs with aria-expanded="false" are clicked, so an open run is never
// toggled shut.
async function waitForKind(page, kind, coexistence) {
  const selector = `.chat-tool-msg-summary[data-tool-kind="${kind}"]`;
  if (PINKIE) {
    await page.waitForFunction(
      (sel) => {
        for (const card of document.querySelectorAll("details.pinkie-process")) {
          card.open = true;
        }
        // Re-check aria-expanded before every click: the skin keys a run's
        // open state by its first toolCallId, and with laolao-tool-kind.js
        // stubbed (no window.__pinkieToolKind.rowCallId) timeline runs all
        // share the key "". One click then opens every run at once (the
        // click handler re-shapes synchronously), so clicking the rest of a
        // pre-collected list would toggle them all shut again.
        for (const btn of document.querySelectorAll(".pinkie-process .cle-run")) {
          if (btn.getAttribute("aria-expanded") === "false") {
            btn.click();
          }
        }
        return [...document.querySelectorAll(sel)].some((el) => el.getClientRects().length > 0);
      },
      selector,
      { polling: 250, timeout: 30000 },
    );
  }
  const row = page.locator(`${selector}:visible`).first();
  await row.waitFor();
  const dot = row.locator(".chat-tool-dot");
  if (coexistence) {
    await dot.waitFor({ state: "detached" });
    const legacyPaint = await row.evaluate((el) => {
      const pseudo = getComputedStyle(el, "::before");
      return (
        el.querySelector(".laolao-tool-dot") !== null ||
        (pseudo.content !== "none" && pseudo.content !== "normal" && pseudo.display !== "none")
      );
    });
    if (!legacyPaint) {
      throw new Error(`missing legacy marker for ${kind}`);
    }
    return;
  }
  await dot.waitFor({ state: "visible" });
  if (PINKIE) {
    const duplicate = await row.evaluate(
      (el) => getComputedStyle(el, "::before").display !== "none",
    );
    if (duplicate) {
      throw new Error(`native and skin markers both paint for ${kind}`);
    }
  }
}

const scenario = {
  assistantName: "Pinkie",
  sessionKey: "agent:project:dashboard:current",
  models: [{ provider: "openai", id: "gpt-5.5", name: "GPT-5.5" }],
  historyMessages: [
    {
      role: "user",
      content: [{ type: "text", text: "查一下仓库里最近的改动，再读一下说明文件。" }],
      timestamp: now - 9000,
    },
    {
      role: "assistant",
      content: [
        { type: "text", text: "我先搜索一下相关改动。" },
        {
          type: "toolCall",
          id: "search-1",
          name: "web_search",
          arguments: { query: "cle-core 最近改动" },
        },
      ],
      stopReason: "toolUse",
      timestamp: now - 8000,
    },
    {
      role: "toolResult",
      toolCallId: "search-1",
      toolName: "web_search",
      content: "找到 3 条相关结果。",
      timestamp: now - 7000,
    },
    {
      role: "assistant",
      content: [
        { type: "text", text: "再读一下说明文件确认。" },
        { type: "toolCall", id: "read-1", name: "read", arguments: { path: "README.md" } },
      ],
      stopReason: "toolUse",
      timestamp: now - 6000,
    },
    {
      role: "toolResult",
      toolCallId: "read-1",
      toolName: "read",
      content: "# 项目说明\n这是一个示例项目。",
      timestamp: now - 5000,
    },
    {
      role: "assistant",
      model: "gpt-5.5",
      provider: "openai",
      content: [{ type: "text", text: "已经查完了：有 3 条相关改动，说明文件也确认过了。" }],
      stopReason: "stop",
      timestamp: now - 4000,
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
    "sessions.list": {
      count: 1,
      defaults: { model: "gpt-5.5", modelProvider: "openai", contextTokens: null },
      path: "",
      ts: now,
      sessions: [
        {
          key: "agent:project:dashboard:current",
          agentId: "project",
          kind: "direct",
          label: "当前对话",
          displayName: "当前对话",
          model: "gpt-5.5",
          modelProvider: "openai",
          lastMessagePreview: "已经查完了",
          updatedAt: now,
        },
      ],
    },
  },
};

async function captureToolStream(coexistence) {
  await captureShots({
    name: coexistence ? "k6-4d-tool-stream-coexistence" : "k6-4d-tool-stream",
    route: "chat",
    scenario,
    async prepare({ page, pinkie }) {
      if (!pinkie || coexistence) {
        return;
      }
      for (const [file, contentType] of BLOCKED_INJECTIONS) {
        // Injections load as `/<file>?v=<hash>`; match the path with or without the query.
        const pattern = new RegExp(`/${file.replaceAll(".", "\\.")}(?:\\?.*)?$`);
        await page.route(pattern, (route) => route.fulfill({ status: 200, contentType, body: "" }));
      }
    },
    async setup({ page, gateway }) {
      if (PINKIE) {
        await page.waitForFunction(
          (legacy) => Boolean(Reflect.get(window, "__laolaoToolStream")?.refresh) === legacy,
          coexistence,
          { timeout: 15000 },
        );
      }
      await page
        .getByText("已经查完了：有 3 条相关改动，说明文件也确认过了。", { exact: true })
        .waitFor({ timeout: 30_000 });
      await page.locator(".sidebar-recent-session").first().waitFor({ state: "attached" });

      // Each history tool call (assistant turn with one inline tool call, then
      // its own result) renders as its own standalone chat-tool-msg-summary
      // button inside a pinkie-process <details> card. Finished cards render
      // closed, so the rows (and their kind dots) are hidden until the card is
      // opened. In pinkie mode laolao-cle-stage.js swallows summary clicks once
      // it has painted a .cle-status line, so open the cards directly instead of
      // clicking. Check the native dot in the migration case and the skin's
      // marker instead when the real legacy stream owns the row.
      await openProcessCards(page);
      await waitForKind(page, "search", coexistence);
      await waitForKind(page, "read", coexistence);

      await page.locator(".agent-chat__input textarea").fill("再跑一条命令确认一下结果。");
      await page.locator(".agent-chat__input .chat-send-btn").click();
      const request = await gateway.waitForRequest("chat.send");
      await gateway.emitGatewayEvent("agent", {
        runId: request.params.idempotencyKey,
        sessionKey: scenario.sessionKey,
        stream: "lifecycle",
        data: { phase: "start" },
      });
      await gateway.emitGatewayEvent("agent", {
        runId: request.params.idempotencyKey,
        sessionKey: scenario.sessionKey,
        stream: "tool",
        data: { phase: "start", name: "run_command", toolCallId: "exec-live-1" },
      });

      // The in-progress run renders as its own pinkie-process timeline card,
      // appended after the two history cards (search, read) — not the
      // activity-group live badge (see note above). .last() is the new live
      // card; .first() would still be the earlier search-history card, which
      // has no exec kind dot and never resolves.
      const card = page.locator(".pinkie-process").last();
      await card.waitFor();
      if (PINKIE) {
        await card.locator(".cle-status").first().waitFor();
      }
      // Re-open every card: the send re-renders the thread and the history
      // cards come back closed.
      await openProcessCards(page);
      await waitForKind(page, "exec", coexistence);
      await waitForKind(page, "search", coexistence);
      await waitForKind(page, "read", coexistence);
      // In bare mode .pinkie-process__status is an empty native placeholder —
      // the super-pinkie skin is what paints a visible cue into it (.cle-status
      // above). The native live cue lives on the composer instead, same as
      // chat-basics.mjs's equivalent wait. In pinkie mode the skin hides that
      // native badge (laolao-redesign.css) and its own run-status bar only
      // appears off pinkie.run.status / gateway views, so the .cle-status wait
      // above is the live cue there.
      if (!PINKIE) {
        await page
          .locator(".agent-chat__composer-run-status .agent-chat__run-status--in-progress")
          .waitFor();
      }
      if (coexistence) {
        const decorations = await page.locator(".chat-tool-dot, .chat-tool-live-badge").count();
        if (decorations !== 0) {
          throw new Error(`found ${decorations} native decorations alongside legacy tool stream`);
        }
      }
    },
  });
}

await captureToolStream(false);
if (PINKIE) {
  await captureToolStream(true);
}
