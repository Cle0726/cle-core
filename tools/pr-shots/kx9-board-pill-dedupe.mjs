// Run with: node --import tsx tools/pr-shots/kx9-board-pill-dedupe.mjs --out shots
// The sidebar must show exactly one "在跑 N" pill before the new-session control.
// On main the legacy laolao-session-board.js injection and the native
// SessionBoardController each drew one (pr-shots #468 / #717, Pinkie + Metre 1440).
// Fails the run when more than one visible pill is on the page.
import { captureShots } from "./lib.mjs";

const now = Date.now();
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
const scenario = {
  assistantName: "Pinkie",
  sessionKey,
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
    "sessions.list": {
      count: 3,
      defaults: { model: "gpt-5.5", modelProvider: "openai", contextTokens: null },
      path: "",
      ts: now,
      sessions: [
        session(sessionKey, "整理周报", {
          hasActiveRun: true,
          status: "running",
          startedAt: now - 7 * 60_000,
        }),
        session("agent:project:pill:build", "修构建脚本", {
          hasActiveRun: true,
          status: "running",
          startedAt: now - 25 * 60_000,
        }),
        session("agent:main:pill:done", "刚做完的会话", {
          status: "done",
          endedAt: now - 60_000,
        }),
      ],
    },
  },
};

async function expectOnePill(page) {
  const pills = page.locator("aside.sidebar .pk-sb-pill:visible");
  await pills.first().waitFor({ state: "visible", timeout: 30_000 });
  // Both boards read their badge right after laolao:sessions-changed; give the
  // slower one time to paint before counting.
  await page.waitForTimeout(2000);
  const count = await pills.count();
  const owner = await page.evaluate(() =>
    globalThis.Pinkie?.sessionBoardUi ? "legacy injection" : "native controller",
  );
  if (count !== 1) {
    throw new Error(
      `expected exactly one visible 在跑 pill, found ${count} (board owner: ${owner})`,
    );
  }
  console.log(`one 在跑 pill: ${(await pills.first().textContent())?.trim()} (${owner})`);
}

await captureShots({
  name: "kx9-board-pill-dedupe",
  route: "chat",
  scenario,
  widths: [1440],
  themes: ["light"],
  async setup({ page }) {
    await expectOnePill(page);
  },
});

await captureShots({
  name: "kx9-board-pill-dedupe-metre",
  route: "chat",
  scenario,
  widths: [1440],
  themes: ["light"],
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
    await page.goto(new URL(`chat?session=${encodeURIComponent(sessionKey)}`, page.url()).href);
    await page.locator('html[data-laolao-mode="metre"]').waitFor({ state: "attached" });
    await expectOnePill(page);
  },
});
