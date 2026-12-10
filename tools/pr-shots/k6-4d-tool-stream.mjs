import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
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

// Re-open finished details and the skin's tool groups on every poll. The
// live turn can replace the whole card between seeing a row and waiting for
// its dot; verify all rows and their real markers in the same DOM pass.
async function waitForToolRows(page, expectedKinds, legacyMode) {
  try {
    await page.waitForFunction(
      ({ kinds, pinkie, coexistence }) => {
        for (const card of document.querySelectorAll("details.pinkie-process:not([open])")) {
          card.open = true;
        }
        if (pinkie) {
          const buttons = [...document.querySelectorAll(".pinkie-process .cle-run")];
          // With legacy call-id lookup blocked, several buttons can share
          // one key. Never click a second stale toggle for the same key.
          const openKeys = new Set(
            buttons
              .filter((btn) => btn.getAttribute("aria-expanded") === "true")
              .map((btn) => btn.dataset.key),
          );
          for (const btn of buttons) {
            if (btn.getAttribute("aria-expanded") === "false" && !openKeys.has(btn.dataset.key)) {
              openKeys.add(btn.dataset.key);
              btn.click();
            }
          }
        }
        const visible = (el) => {
          if (!el || getComputedStyle(el).visibility !== "visible") {
            return false;
          }
          const { width, height } = el.getBoundingClientRect();
          return width > 0 && height > 0;
        };
        const rows = [...document.querySelectorAll(".chat-tool-msg-summary")].filter(visible);
        return kinds.every((kind) =>
          rows.some((row) => {
            if (row.getAttribute("data-tool-kind") !== kind) {
              return false;
            }
            if (pinkie) {
              const summary = row
                .closest(".chat-group--timeline-tools")
                ?.querySelector(":scope > .cle-run");
              if (
                !visible(summary) ||
                row.getBoundingClientRect().top < summary.getBoundingClientRect().bottom
              ) {
                return false;
              }
            }
            const native = row.querySelector(".chat-tool-dot");
            const pseudo = getComputedStyle(row, "::before");
            const skinMarker =
              pseudo.content !== "none" && pseudo.content !== "normal" && pseudo.display !== "none";
            if (coexistence) {
              return !native && (visible(row.querySelector(".laolao-tool-dot")) || skinMarker);
            }
            return visible(native) && native.getAttribute("data-kind") === kind && !skinMarker;
          }),
        );
      },
      { kinds: expectedKinds, pinkie: PINKIE, coexistence: legacyMode },
      { polling: 200, timeout: 30000 },
    );
  } catch (error) {
    const rows = await page.evaluate(() =>
      [...document.querySelectorAll(".chat-tool-msg-summary")].map((row) => ({
        kind: row.getAttribute("data-tool-kind"),
        native: row.querySelector(".chat-tool-dot")?.getAttribute("data-kind"),
        folded: Boolean(row.closest("[data-cle-folded]")),
        cardOpen: row.closest("details.pinkie-process")?.open,
        width: Math.round(row.getBoundingClientRect().width),
        detailTop: row.getBoundingClientRect().top,
        summaryBottom: row
          .closest(".chat-group--timeline-tools")
          ?.querySelector(":scope > .cle-run")
          ?.getBoundingClientRect().bottom,
        pseudo: getComputedStyle(row, "::before").display,
      })),
    );
    console.error(
      `[tool-stream] ${legacyMode ? "coexistence" : "native"} expected ${expectedKinds}: ${JSON.stringify(rows)}`,
    );
    throw error;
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
    async setup({ page, gateway, theme }) {
      if (PINKIE) {
        await page.waitForFunction(
          (legacy) => Boolean(Reflect.get(window, "__laolaoToolStream")?.refresh) === legacy,
          coexistence,
          { timeout: 15000 },
        );
        // The generic capture helper waits for these after setup; resolve
        // them here too, so no startup transition separates DOM proof and shot.
        await page.locator(`html[data-theme-mode="${theme}"]`).waitFor();
        await page.locator("#laolao-session-manager").waitFor();
        await page.locator("#laolao-splash").waitFor({ state: "hidden" });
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
      await waitForToolRows(page, ["search", "read"], coexistence);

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
      await waitForToolRows(page, ["exec", "search", "read"], coexistence);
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

// The live app shots above exercise the timeline integration. The CSS
// fixture here mirrors the mounted row shape covered in Vitest, and lets
// Chromium exercise color tokens, :has() and accessibility media queries
// even though the skin's normal timeline uses its own active-run cue.
async function checkBadgeInChromium() {
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage({ reducedMotion: "no-preference" });
    await page.setContent(`
      <style>
        :root { --accent: #b64071; --muted: #807181; --radius-full: 9999px; }
        button { background: transparent; }
        .pinkie-process .chat-tool-msg-summary::before {
          content: "";
          display: inline-block;
          width: 6px;
          height: 6px;
          background: currentColor;
        }
      </style>
      <div class="pinkie-process">
        <button id="active" class="chat-tool-msg-summary" data-tool-live="1">
          <span class="chat-tool-live-badge">正在执行</span>
          <span class="chat-tool-dot" data-kind="search"></span>
        </button>
        <button id="idle" class="chat-tool-msg-summary">
          <span class="chat-tool-dot" data-kind="other"></span>
        </button>
        <button id="skin-only" class="chat-tool-msg-summary">Skin marker only</button>
      </div>
    `);
    await page.addStyleTag({
      path: fileURLToPath(new URL("../../ui/src/styles/boot/834-tool-stream.css", import.meta.url)),
    });
    const checkColor = (selector) =>
      page.locator(selector).evaluate((el) => getComputedStyle(el).backgroundColor);
    const marker = page.locator("#active .chat-tool-dot");
    const pseudoDisplay = (selector) =>
      page.locator(selector).evaluate((row) => getComputedStyle(row, "::before").display);
    assert.equal(await pseudoDisplay("#skin-only"), "inline-block", "skin-only row keeps its dot");
    assert.equal(await pseudoDisplay("#active"), "none", "the native dot suppresses the skin dot");
    assert.equal(await marker.count(), 1);
    assert.ok((await marker.boundingBox())?.width > 0, "one native dot remains visible");
    const badge = page.locator("#active .chat-tool-live-badge");
    assert.equal(await checkColor("#active .chat-tool-dot"), "rgb(182, 64, 113)");
    assert.equal(await checkColor("#idle .chat-tool-dot"), "rgb(128, 113, 129)");
    const neutral = await checkColor("#idle");
    assert.notEqual(await checkColor("#active"), neutral, "only the active row has a tint");
    assert.equal(
      await badge.evaluate((el) => getComputedStyle(el).animationName),
      "chatToolLiveBadgePulse",
    );
    assert.ok((await badge.boundingBox())?.width > 0);
    await page.emulateMedia({ reducedMotion: "reduce" });
    assert.equal(await badge.evaluate((el) => getComputedStyle(el).animationName), "none");
    await page.locator("#active").evaluate((row) => {
      const legacy = document.createElement("span");
      legacy.className = "laolao-tool-dot";
      row.append(legacy);
    });
    assert.equal(
      await checkColor("#active"),
      neutral,
      "yielding to legacy removes the native row tint",
    );
    assert.equal(await badge.boundingBox(), null);
    assert.equal(await marker.boundingBox(), null);
  } finally {
    await browser.close();
  }
}

await checkBadgeInChromium();
