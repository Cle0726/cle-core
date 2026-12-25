// Run with: node --import tsx tools/pr-shots/env-modes.mjs --out shots
// 「环境」面板在每个模式里打开的样子，日夜各一张。只用模拟网关。
import { captureShots } from "./lib.mjs";

const scenario = (mode, agent) => ({
  assistantName: mode === "metre" ? "Metre" : "Pinkie",
  activeMode: mode,
  sessionKey: `agent:${agent}:main`,
  historyMessages: [],
  methodResponses: {
    "pinkie.fs.git": { ok: true, repo: false },
    "pinkie.artifacts.list": { ok: true, items: [] },
    "pinkie.project.bind": { binding: null },
    "pinkie.work.status": {
      background: [{ id: "a", state: "running", command: "整理资料", startedAt: Date.now() }],
    },
    "pinkie.connectors.list": { catalog: [], servers: [{ name: "Gmail", enabled: true }] },
    "pinkie.phone.status": { available: true, enabled: true, screen: false },
    "cron.list": { jobs: [] },
  },
});

const modes = [
  ["chat", "main"],
  ["thinking", "thinking"],
  ["learning", "learning"],
  ["unrestricted", "unrestricted"],
  ["metre", "metre"],
];
const failed = [];
for (const [mode, agent] of modes) {
  try {
    await captureShots({
      name: `envmode-${mode}`,
      route: "chat",
      scenario: scenario(mode, agent),
      widths: [1440],
      // 学习模式藏着默认的会话列表，换一个看得见的就绪标志。
      ready: ".pk-env-toggle",
      prepare: ({ page }) =>
        page.addInitScript(() => localStorage.setItem("pinkie.env-panel.open", "1")),
      setup: async ({ page }) => {
        await page.locator(".pk-env__row").filter({ hasText: "记忆" }).waitFor({ timeout: 30_000 });
        await page.locator("#laolao-splash").waitFor({ state: "hidden", timeout: 30_000 });
        await page.waitForTimeout(1200);
      },
    });
  } catch (error) {
    failed.push(`${mode}: ${String(error).split("\n")[0]}`);
  }
}
if (failed.length) throw new Error(`没截成：\n${failed.join("\n")}`);
