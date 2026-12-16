// Run with: node --import tsx tools/pr-shots/kx9-board-pill-dedupe.mjs --out shots
// The sidebar must show exactly one "在跑 N" pill before the new-session control.
// On main the legacy laolao-session-board.js injection and the native
// SessionBoardController each drew one (pr-shots #468 / #717, Pinkie + Metre 1440).
// The native board owns the pill and marks it data-native; the legacy injection
// yields to that marker (super-pinkie win/kx9-board-pill-legacy-yield). This run
// installs super-pinkie main, which does not yield yet, so the legacy pill script
// is answered with an empty 200 (its data engine laolao-session-board-data.js is
// untouched) and the run fails unless it was requested. Fails the run unless
// exactly one visible pill is on the page and it is the native one.
import { captureShots } from "./lib.mjs";

const now = Date.now();
const LEGACY_PILL_RE = /\/laolao-session-board\.js(\?|$)/;
let blockedLegacy = 0;
async function blockLegacyPill({ page }) {
  await page.route(LEGACY_PILL_RE, (route) => {
    blockedLegacy += 1;
    return route.fulfill({ status: 200, contentType: "text/javascript", body: "" });
  });
}
const sessionKey = "agent:main:pill:current";
const session = (key, label, extra) => ({
  key,
  agentId: key.split(":")[1],
  kind: "direct",
  label,
  displayName: label,
  updatedAt: now - 3000,
  ...extra,
});
const buildScenario = (current, others, extraResponses = {}) => ({
  assistantName: "Pinkie",
  sessionKey: current,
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
    "sessions.usage": { cost: 0.42 },
    ...extraResponses,
    "sessions.list": {
      count: 3,
      defaults: { model: "gpt-5.5", modelProvider: "openai", contextTokens: null },
      path: "",
      ts: now,
      sessions: [
        session(current, "整理周报", {
          hasActiveRun: true,
          status: "running",
          startedAt: now - 7 * 60_000,
        }),
        session(others.running, "修构建脚本", {
          hasActiveRun: true,
          status: "running",
          startedAt: now - 25 * 60_000,
        }),
        session(others.done, "刚做完的会话", {
          status: "done",
          endedAt: now - 60_000,
        }),
      ],
    },
  },
});
const scenario = buildScenario(sessionKey, {
  running: "agent:project:pill:build",
  done: "agent:main:pill:done",
});
// Metre is derived from agent:metre:* keys (an agent:main session pulls the page
// back out of Metre), and metre-lock would send a locked Metre back to chat —
// same setup as k6-metre-allow.mjs.
const metreSessionKey = "agent:metre:pill:current";
// With an empty history Metre opens on a fresh 新会话 draft instead of the mocked
// list (run 48120632734 debug shot), so seed a turn like k6-metre-session-board.mjs.
const METRE_REPLY = "正在分给几个声部一起整理。";
const metreScenario = {
  ...buildScenario(
    metreSessionKey,
    { running: "agent:metre:pill:build", done: "agent:metre:pill:done" },
    { "pinkie.guard.metreStatus": { locked: false, required: false, unlocked: true } },
  ),
  models: [{ provider: "openai", id: "gpt-5.5", name: "GPT-5.5" }],
  historyMessages: [
    { role: "user", content: [{ type: "text", text: "把周报整理一下。" }], timestamp: now - 9000 },
    {
      role: "assistant",
      model: "gpt-5.5",
      provider: "openai",
      content: [{ type: "text", text: METRE_REPLY }],
      stopReason: "stop",
      timestamp: now - 8000,
    },
  ],
};

async function expectOnePill(page) {
  const pills = page.locator("aside.sidebar .pk-sb-pill:visible");
  await pills
    .first()
    .waitFor({ state: "visible", timeout: 30_000 })
    .catch(async (error) => {
      const sidebar = await page
        .locator("aside.sidebar")
        .first()
        .textContent()
        .catch(() => "(no aside.sidebar)");
      throw new Error(
        `no visible 在跑 pill; sidebar text: ${(sidebar ?? "").replace(/\s+/g, " ").slice(0, 400)}`,
        { cause: error },
      );
    });
  // Both boards read their badge right after laolao:sessions-changed; give the
  // slower one time to paint before counting.
  await page.waitForTimeout(2000);
  const count = await pills.count();
  const native = await page.locator("aside.sidebar .pk-sb-pill[data-native]:visible").count();
  if (count !== 1 || native !== 1) {
    throw new Error(
      `expected exactly one visible native 在跑 pill, found ${count} (${native} native)`,
    );
  }
  if (blockedLegacy === 0) {
    throw new Error("laolao-session-board.js was never requested; the block proves nothing");
  }
  console.log(`one native 在跑 pill: ${(await pills.first().textContent())?.trim()}`);
}

await captureShots({
  name: "kx9-board-pill-dedupe",
  route: "chat",
  scenario,
  widths: [1440],
  themes: ["light"],
  prepare: blockLegacyPill,
  async setup({ page }) {
    await expectOnePill(page);
  },
});

await captureShots({
  name: "kx9-board-pill-dedupe-metre",
  route: "chat",
  scenario: metreScenario,
  widths: [1440],
  themes: ["light"],
  prepare: blockLegacyPill,
  async setup({ page }) {
    // captureShots seeds project mode; this init script runs after it, so the
    // reload boots straight into Metre (same as k6-metre-allow.mjs).
    await page.addInitScript(() => {
      localStorage.setItem("laolao:active-mode", "metre");
      localStorage.setItem("laolao.workspaceMode.v1", "metre");
      const markMetre = () => document.documentElement?.setAttribute("data-laolao-mode", "metre");
      markMetre();
      document.addEventListener("readystatechange", () => {
        if (document.readyState === "interactive") {
          markMetre();
        }
      });
    });
    await page.goto(
      new URL(`chat?session=${encodeURIComponent(metreSessionKey)}`, page.url()).href,
    );
    await page.locator('html[data-laolao-mode="metre"]').waitFor({ state: "attached" });
    await page.getByText(METRE_REPLY, { exact: true }).first().waitFor({ timeout: 30_000 });
    await expectOnePill(page);
  },
});
