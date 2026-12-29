// 「减少动效」打开时，思考的 three.js 动画照常播放：真浏览器里驱动一轮思考，把 DOM 和画面结果打进日志。
// Run with: node --import tsx tools/pr-shots/cle-thinking-reduce-motion.mjs --out <dir>
import assert from "node:assert/strict";
import { captureShots } from "./lib.mjs";

if ((process.env.SHOTS_MODE || "pinkie") !== "pinkie") {
  console.log("[cle-reduce-motion] Skipping: requires SHOTS_MODE=pinkie");
  process.exit(0);
}

const now = Date.now();

function scenarioFor(sessionKey, activeMode) {
  return {
    assistantName: "Pinkie",
    sessionKey,
    activeMode,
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
            agentId: activeMode,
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
}

// 和 k6-12d 一样：挡掉注入版过程卡，让原生过程卡接手。「减少动效」在应用启动前就打开。
async function prepare({ page }) {
  await page.addInitScript(() => localStorage.setItem("pinkie.motion.reduce.v1", "1"));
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

async function startThinking(page, gateway, scenario) {
  const { sessionKey, historyMessages } = scenario;
  await page.locator("#laolao-splash").waitFor({ state: "hidden" });
  const followUp = "接下来请继续整理重点。";
  await page.locator(".agent-chat__input textarea").fill(followUp);
  await page.locator(".agent-chat__input .chat-send-btn").click();
  const request = await gateway.waitForRequest("chat.send");
  const runId = request.params.idempotencyKey;
  const history = [
    ...historyMessages,
    {
      role: "user",
      content: [{ type: "text", text: followUp }],
      timestamp: Date.now(),
      __openclaw: { id: "reduce-motion-followup", seq: 2, idempotencyKey: `${runId}:user` },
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
  await emit("thinking", { delta: "先看看项目说明文件，确认结构和已有的重点记录。" });
  await page.locator(".cle-glyph--live canvas").first().waitFor({ timeout: 30_000 });
  return { emit, runId, history, sessionKey };
}

const state = (page) =>
  page.evaluate(() => {
    const canvases = document.querySelectorAll(".cle-glyph--live canvas");
    return {
      mode: document.documentElement.getAttribute("data-laolao-mode"),
      reduce: document.documentElement.hasAttribute("data-pinkie-reduce-motion"),
      dimming: document.documentElement.hasAttribute("data-cle-live"),
      canvases: canvases.length,
      sameCanvas: canvases[0]?.dataset.seen === "1",
    };
  });

// 两张相隔 600ms 的小标截图不一样，就是粒子还在动。
async function moving(page) {
  const glyph = page.locator(".cle-glyph--live").first();
  const first = await glyph.screenshot();
  await page.waitForTimeout(600);
  return !first.equals(await glyph.screenshot());
}

const setReduce = (page, reduce) =>
  page.evaluate((value) => window.__pinkieMotion.set(value), reduce);

const setHidden = (page, hidden) =>
  page.evaluate((value) => {
    if (value) {
      Object.defineProperty(document, "hidden", { configurable: true, get: () => true });
    } else {
      delete document.hidden;
    }
    document.dispatchEvent(new Event("visibilitychange"));
  }, hidden);

async function checkLive(page, label) {
  // 让开场的聚拢播完再比画面。
  await page.waitForTimeout(1500);
  await page.evaluate(() => {
    document.querySelector(".cle-glyph--live canvas").dataset.seen = "1";
  });
  const report = { label, setBefore: { ...(await state(page)), moving: await moving(page) } };
  await setReduce(page, false);
  report.switchedToFull = { ...(await state(page)), moving: await moving(page) };
  await setReduce(page, true);
  report.switchedBack = { ...(await state(page)), moving: await moving(page) };
  await setHidden(page, true);
  await page.waitForTimeout(500);
  report.windowHidden = { moving: await moving(page) };
  await setHidden(page, false);
  report.windowShown = { moving: await moving(page) };
  console.log("[cle-reduce-motion]", JSON.stringify(report));

  for (const step of [report.setBefore, report.switchedBack]) {
    assert.equal(step.reduce, true);
    assert.equal(step.dimming, false);
    assert.equal(step.canvases, 1);
    assert.equal(step.sameCanvas, true);
    assert.equal(step.moving, true);
  }
  assert.equal(report.switchedToFull.reduce, false);
  assert.equal(report.switchedToFull.dimming, true);
  assert.equal(report.switchedToFull.sameCanvas, true);
  assert.equal(report.windowHidden.moving, false);
  assert.equal(report.windowShown.moving, true);
}

const ordinary = scenarioFor("agent:project:reduce-motion:current", "project");
const metre = scenarioFor("agent:metre:main", "metre");

await captureShots({
  name: "cle-reduce-motion-thinking",
  route: "chat",
  prepare,
  scenario: ordinary,
  widths: [1440],
  async setup({ page, gateway, theme }) {
    await startThinking(page, gateway, ordinary);
    await checkLive(page, `ordinary-${theme}`);
  },
});

await captureShots({
  name: "cle-reduce-motion-done",
  route: "chat",
  prepare,
  scenario: ordinary,
  widths: [1440],
  themes: ["light"],
  async setup({ page, gateway }) {
    const { emit, runId, history, sessionKey } = await startThinking(page, gateway, ordinary);
    const final = {
      role: "assistant",
      content: [{ type: "text", text: "项目说明已经看过，重点整理好了。" }],
      timestamp: Date.now(),
    };
    await gateway.setHistoryMessages([...history, final]);
    await gateway.emitGatewayEvent("chat", { message: final, runId, sessionKey, state: "final" });
    await emit("lifecycle", { phase: "end", stopReason: "stop" });
    await gateway.patchSession(sessionKey, {
      hasActiveRun: false,
      activeRunIds: [],
      status: "done",
    });
    // 落款播完换回静态签名，之后没有任何画布在跑。
    await page.waitForFunction(() => !document.querySelector(".cle-glyph--live"), null, {
      timeout: 30_000,
    });
    console.log("[cle-reduce-motion]", JSON.stringify({ label: "done", ...(await state(page)) }));
  },
});

await captureShots({
  name: "cle-reduce-motion-metre",
  route: "chat",
  prepare,
  scenario: metre,
  widths: [1440],
  themes: ["light"],
  async setup({ page, gateway }) {
    await startThinking(page, gateway, metre);
    await checkLive(page, "metre");
  },
});
