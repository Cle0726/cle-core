// Run with: node --import tsx tools/pr-shots/k6-9-session-board.mjs --out shots
// K6-9: sidebar "在跑 N" pill + slide-out panel, mounted from cle-core source.
import { captureShots } from "./lib.mjs";

const now = Date.now();
const sessionKey = "agent:main:board:current";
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
      count: 4,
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
          hasActiveRun: true,
          status: "running",
          startedAt: now - 7 * 60_000,
          updatedAt: now - 2000,
          model: "gpt-5.5",
          totalTokens: 52000,
          contextTokens: 128000,
        },
        {
          key: "agent:project:board:build",
          agentId: "project",
          kind: "direct",
          label: "修构建脚本",
          displayName: "修构建脚本",
          hasActiveRun: true,
          status: "running",
          startedAt: now - 25 * 60_000,
          updatedAt: now - 5000,
          totalTokens: 118000,
          contextTokens: 128000,
        },
        {
          key: "agent:main:board:queued",
          agentId: "main",
          kind: "direct",
          label: "排队的会话",
          displayName: "排队的会话",
          status: "queued",
          updatedAt: now - 9000,
        },
        {
          key: "agent:main:board:done",
          agentId: "main",
          kind: "direct",
          label: "刚做完的会话",
          displayName: "刚做完的会话",
          status: "done",
          endedAt: now - 60_000,
          updatedAt: now - 60_000,
        },
      ],
    },
  },
};

await captureShots({
  name: "k6-9-session-board",
  route: "chat",
  scenario,
  widths: [1440, 820],
  async setup({ page, gateway, width }) {
    await page.locator(".sidebar-recent-session").first().waitFor({ state: "attached" });
    const pill = page.locator(".pk-sb-pill");
    await pill.waitFor({ state: "visible", timeout: 30_000 });
    if (width < 900) {
      return;
    }
    await pill.click();
    await page.locator(".pk-sb-panel .pk-sb-row").first().waitFor();
    await page.locator("[data-sb-expand]").first().click();
    await gateway.waitForRequest("sessions.usage");
    await page.locator("[data-sb-cost]").filter({ hasText: "$0.420" }).waitFor();
  },
});
