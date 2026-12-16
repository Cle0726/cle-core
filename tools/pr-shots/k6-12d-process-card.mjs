import { captureShots } from "./lib.mjs";

const now = Date.now();
const sessionKey = "agent:project:process-card:current";

const scenario = {
  assistantName: "Pinkie",
  sessionKey,
  models: [{ provider: "openai", id: "gpt-5.5", name: "GPT-5.5" }],
  historyMessages: [
    {
      role: "user",
      content: [{ type: "text", text: "帮我看看项目文件，整理一下重点。" }],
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
    "sessions.list": {
      count: 1,
      defaults: { model: "gpt-5.5", modelProvider: "openai", contextTokens: null },
      path: "",
      ts: now,
      sessions: [
        {
          key: sessionKey,
          agentId: "project",
          kind: "direct",
          label: "当前对话",
          displayName: "当前对话",
          model: "gpt-5.5",
          modelProvider: "openai",
          lastMessagePreview: "帮我看看项目文件，整理一下重点。",
          updatedAt: now,
        },
      ],
    },
  },
};

// K6-12d: the process card's thinking box and status pill only render once a
// run is actually live (ProcessCardController.getSnapshot is empty for a
// card with no active run). Drive a full lifecycle through the mock gateway
// so both new Lit components (laolao-process-thinking, laolao-process-status)
// have real content: run-start -> a thinking burst long enough to show the
// shimmer label and typed text -> a tool call -> a second thinking burst ->
// finish.
async function prepare({ page }) {
  // Keep the entire Pinkie skin enabled; suppress only the legacy DOM writer
  // and its styles, so this run cannot pass on the injected implementation.
  await page.route(/\/laolao-process-card\.(js|css)(?:\?.*)?$/u, (route) =>
    route.fulfill({
      status: 200,
      contentType: route.request().url().split("?")[0].endsWith(".css")
        ? "text/css"
        : "text/javascript",
      body: "",
    }),
  );
}

const finalThought = "文件内容已经读到了，接下来整理成一句话总结给用户。";

async function driveLiveRun(page, gateway) {
  const followUp = "接下来请继续整理重点。";
  await page.locator("#laolao-session-manager").waitFor();
  await page.locator("#laolao-splash").waitFor({ state: "hidden" });
  const sentAt = Date.now();
  await page.locator(".agent-chat__input textarea").fill(followUp);
  await page.locator(".agent-chat__input .chat-send-btn").click();
  const request = await gateway.waitForRequest("chat.send");
  const runId = request.params.idempotencyKey;
  // The UI reconciles its optimistic user row with chat.history on tool activity.
  // Real history includes the new turn; a static fixture would discard it and
  // strand the live status on a different card.
  const history = [
    ...scenario.historyMessages,
    {
      role: "user",
      content: [{ type: "text", text: followUp }],
      timestamp: sentAt,
      __openclaw: { id: "process-card-followup", seq: 2, idempotencyKey: `${runId}:user` },
    },
  ];
  await gateway.setHistoryMessages(history);
  await gateway.patchSession(sessionKey, {
    hasActiveRun: true,
    activeRunIds: [runId],
    status: "running",
  });
  const emit = (stream, data) =>
    gateway.emitGatewayEvent("agent", { runId, sessionKey, stream, data });

  await emit("lifecycle", { phase: "start" });
  const turn = page.locator(`[data-pinkie-process="pinkie:process:${sessionKey}:run:${runId}"]`);
  const card = turn.locator("details.pinkie-process");
  await card.waitFor();
  if (!(await card.evaluate((node) => node.open))) {
    await card.locator("summary").click();
  }

  await emit("thinking", { delta: "先看看项目说明文件，确认结构和已有的重点记录。" });
  await turn
    .locator("laolao-process-thinking .pinkie-thinking")
    .first()
    .waitFor({ timeout: 10_000 })
    .catch(async (error) => {
      const diagnostic = await page.evaluate(() =>
        [...document.querySelectorAll("openclaw-chat-pane")].map((p) => ({
          key: p.processCardController?.getSnapshot()?.cardKey,
          state: p.processCardController?.getSnapshot()?.statusState,
          thoughts: p.processCardController?.getSnapshot()?.episodes?.length,
          legacy: p.processCardController?.isLegacyActive(),
          liveRun: p.state?.chatRunId,
          session: p.state?.sessionKey,
          turns: [...p.querySelectorAll("[data-pinkie-process]")].map((row) => ({
            key: row.dataset.pinkieProcess,
            open: row.querySelector("details")?.open,
            slots: [...row.querySelectorAll("laolao-process-thinking")].map(
              (s) => s.episodes?.length,
            ),
          })),
        })),
      );
      throw new Error(`Missing thinking on live turn: ${JSON.stringify(diagnostic)}`, {
        cause: error,
      });
    });
  await page.locator(".pinkie-thinking.is-live .pinkie-thinking__label").first().waitFor();

  // A live tool event only moves the card to "working"; .chat-timeline-tool-row
  // is drawn for history timeline steps, never for the live stream (CI run
  // 47952639456 timed out waiting for it in Pinkie mode).
  await emit("tool", { phase: "start", name: "read", toolCallId: "read-1" });
  try {
    await turn.locator('laolao-process-status .pinkie-status-pill[data-state="working"]').waitFor({
      state: "attached",
      timeout: 10_000,
    });
  } catch (error) {
    // This browser contains only the synthetic fixture above. Record keys,
    // not the transcript, to distinguish a stale run from an empty slot.
    const debug = await page.evaluate(() => ({
      panes: [...document.querySelectorAll("openclaw-chat-pane")].map((p) => {
        const snapshot = p.processCardController?.getSnapshot();
        return {
          session: p.state?.sessionKey,
          run: p.state?.chatRunId,
          key: snapshot?.cardKey,
          state: snapshot?.statusState,
        };
      }),
      cards: [...document.querySelectorAll("[data-pinkie-process]")].map((c) => ({
        key: c.dataset.pinkieProcess,
        status: c.querySelector("laolao-process-status")?.view?.state,
        pill: c.querySelector(".pinkie-status-pill")?.dataset.state,
      })),
    }));
    throw new Error(`Missing working state on the live turn: ${JSON.stringify(debug)}`, {
      cause: error,
    });
  }
  // Real pane boundary: exercise its controller's actual resolveCardKey, and
  // check that the very same snapshot traverses pane -> chat view -> thread
  // into this turn's native Lit slot. A disconnected lookup must not pass.
  await page.waitForFunction(
    (ids) => {
      const key = `pinkie:process:${ids.sessionKey}:run:${ids.runId}`;
      const owner = [...document.querySelectorAll("[data-pinkie-process]")].find(
        (row) => row.dataset.pinkieProcess === key,
      );
      const pane = owner?.closest("openclaw-chat-pane");
      const snapshot = pane?.processCardController?.getSnapshot();
      const slot = owner?.querySelector("laolao-process-status");
      return (
        snapshot?.cardKey === key &&
        snapshot?.episodes?.length > 0 &&
        snapshot?.statusState === "working" &&
        slot?.view?.state === snapshot.statusState &&
        slot?.view?.phrase === snapshot.statusPhrase &&
        slot?.querySelector(".pinkie-status__phrase")?.textContent === snapshot.statusPhrase
      );
    },
    { sessionKey, runId },
    { timeout: 10_000 },
  );
  await emit("tool", { phase: "result", toolCallId: "read-1" });

  await emit("thinking", { delta: finalThought });
  await page.locator("laolao-process-status").first().waitFor();
  await page.locator(".pinkie-status-pill").first().waitFor();

  return { emit, runId, history, turn };
}

await captureShots({
  name: "k6-12d-process-card-live",
  route: "chat",
  prepare,
  scenario,
  async setup({ page, gateway }) {
    await driveLiveRun(page, gateway);
    // Capture mid-run: thinking box open+shimmer, status pill showing a
    // sticker, phrase and elapsed time, tool row folded into the card.
    await page.locator(".pinkie-status-pill[data-state]").first().waitFor();
  },
});

await captureShots({
  name: "k6-12d-process-card-done",
  route: "chat",
  prepare,
  scenario,
  widths: [1440],
  themes: ["light"],
  async setup({ page, gateway }) {
    const { emit, runId, history, turn } = await driveLiveRun(page, gateway);
    // The mock can emit a whole turn within one paint. Let the final thinking
    // delta actually draw before ending the run, as opposed to photographing a
    // working typewriter next to a done pill.
    await turn.getByText(finalThought, { exact: true }).waitFor({ state: "visible" });
    const final = {
      role: "assistant",
      content: [{ type: "text", text: "项目说明已经看过，重点整理好了。" }],
      timestamp: Date.now(),
    };
    await gateway.setHistoryMessages([...history, final]);
    await gateway.emitGatewayEvent("chat", { message: final, runId, sessionKey, state: "final" });
    // Install the locator before the event: "done" is intentionally transient.
    const done = turn.locator('laolao-process-status .pinkie-status-pill[data-state="done"]');
    const completion = done.waitFor({ state: "visible", timeout: 10_000 });
    // Both signals must be processed before any post-run sessions.list refresh.
    await emit("lifecycle", { phase: "end", stopReason: "stop" });
    // Capture after finish: status pill settles on "done" (no shimmer), the
    // thinking box collapses to closed-but-reopenable, the card's own title
    // text takes over from the live status row.
    await gateway.patchSession(sessionKey, {
      hasActiveRun: false,
      activeRunIds: [],
      status: "done",
    });
    await completion.catch(async (error) => {
      const state = await turn
        .evaluate(
          (card) => {
            const slot = card.querySelector("laolao-process-status");
            const pane = document.querySelector("openclaw-chat-pane");
            const snap = pane?.processCardController?.getSnapshot(card.dataset.pinkieProcess);
            return {
              key: card.dataset.pinkieProcess,
              snapshotState: snap?.statusState,
              slot: slot?.view,
              htmlState: slot?.querySelector(".pinkie-status-pill")?.dataset.state,
              run: pane?.state?.chatRunId,
              state: pane?.processCardController?.getSnapshot()?.statusState,
            };
          },
          undefined,
          { timeout: 2000 },
        )
        .catch(() => ({ missingTurn: true }));
      throw new Error(`Missing done state after final + lifecycle end: ${JSON.stringify(state)}`, {
        cause: error,
      });
    });
    const lastBox = turn.locator(".pinkie-thinking").filter({ hasText: finalThought });
    const head = lastBox.locator(".pinkie-thinking__head");
    const folded = lastBox.locator('.pinkie-thinking__head[aria-expanded="false"]');
    await folded.waitFor({ state: "visible", timeout: 5000 });
    // Verify the text remains accessible on request; return to the actual
    // settled state for the screenshot.
    await head.click();
    await lastBox.locator('.pinkie-thinking__head[aria-expanded="true"]').waitFor();
    await lastBox.getByText(finalThought, { exact: true }).waitFor({ state: "visible" });
    await head.click();
    await folded.waitFor({ state: "visible" });
    if ((await turn.locator(".pinkie-thinking:is(.is-typing,.is-live,.is-open)").count()) !== 0) {
      throw new Error("Finished process still displays an active thinking box");
    }
    await done.waitFor({ state: "visible", timeout: 2000 });
  },
});
